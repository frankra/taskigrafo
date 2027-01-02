import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearAllTasks,
  createDefaultTaskList,
  DEFAULT_LIST_ID,
  DEFAULT_LIST_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_SYNC_META,
  getAllTasks,
  getDriveSession,
  getSettings,
  getSyncMeta,
  getTaskLists,
  putTask,
  putTasks,
  replaceAllTasks,
  saveDriveSession,
  saveSettings,
  saveSyncMeta,
  saveTaskLists,
} from '../lib/db';
import {
  buildSharedDriveFilename,
  createSharedDriveListFile,
  deleteRemoteDbFile,
  DRIVE_APPDATA_SCOPE,
  DRIVE_FILE_SCOPE,
  DriveAccessRevokedError,
  fetchDriveFileAccess,
  fetchDriveUserProfile,
  getDriveFilenameForList,
  isGooglePickerConfigured,
  isGoogleSyncConfigured,
  listRemoteAppDataFiles,
  openGoogleDrivePicker,
  removeDriveFilePermission,
  requestGoogleAccessToken,
  revokeGoogleAccessToken,
  shareDriveFileWithEmail,
  syncWithGoogleDrive,
} from '../lib/driveSync';
import { requestShakePermission } from '../lib/bugReport';
import { summarizeMarkdownNotes } from '../lib/markdown';
import { createSampleTasks } from '../lib/seed';
import { trackEvent } from '../lib/telemetry';
import { parseAndValidateSnapshotJson } from '../lib/validation';
import {
  buildChildrenMap,
  buildLiveTaskMap,
  computeAllVisualStates,
  computeGraphMetrics,
  generateId,
  getDescendantIds,
  partitionTasksByArchive,
  pruneOldTombstones,
  reconcileInFlightSync,
  wouldCreateCycle,
} from '../lib/tree';

export const MAX_TITLE_LENGTH = 300;
export const MAX_NOTES_LENGTH = 10_000;

function toScrubbedTombstone(task: Task, now: number): Task {
  return {
    ...task,
    parentId: null,
    title: '',
    notes: undefined,
    completed: false,
    priority: 'none',
    dueDate: null,
    assigneeEmail: null,
    completedAt: null,
    archivedAt: null,
    openCount: undefined,
    closedCount: undefined,
    lastClosedAt: null,
    deletedAt: now,
    updatedAt: now,
  };
}
import type {
  AppSettings,
  DbSnapshot,
  DeleteSubtreeStrategy,
  FabPosition,
  ListBehaviorSettings,
  Priority,
  SyncMeta,
  SyncStatusKind,
  Task,
  TaskList,
  ThemeMode,
  ViewMode,
} from '../types/task';

export interface ToastMessage {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  action?: {
    label: string;
    onClick: () => void;
  };
}

export interface TaskInput {
  title: string;
  notes?: string;
  priority: Priority;
  dueDate: string | null;
  parentId: string | null;
  assigneeEmail?: string | null;
  /** 'top' places the new task at the top of its priority/dueDate sibling group */
  insertAt?: 'top' | 'bottom';
}

interface HistoryEntry {
  id: number;
  listId: string;
  label: string;
  before: Task[];
  after: Task[];
  expandOnUndo?: string | null;
  expandOnRedo?: string | null;
}

const MAX_HISTORY_ENTRIES = 50;

function truncateTitle(title: string, maxLen: number = 32): string {
  return title.length > maxLen ? `${title.slice(0, maxLen)}…` : title;
}

function isNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    if (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('network error') ||
      msg.includes('load failed') ||
      msg.includes('offline')
    ) {
      return true;
    }
  }
  return false;
}

export function useTaskStore() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const tasksRef = useRef<Task[]>([]);
  const [lists, setLists] = useState<TaskList[]>(() => [createDefaultTaskList()]);
  const listsRef = useRef<TaskList[]>(lists);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  settingsRef.current = settings;
  const activeListIdRef = useRef<string>(DEFAULT_LIST_ID);
  const [syncMeta, setSyncMeta] = useState<SyncMeta>(DEFAULT_SYNC_META);
  const syncMetaRef = useRef<SyncMeta>(DEFAULT_SYNC_META);
  const [isSyncing, setIsSyncing] = useState(false);
  const [accessToken, setAccessToken] = useState<{
    token: string;
    expiresAt: number;
    scopes?: string[];
  } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const syncInFlightRef = useRef(false);
  const [autoSyncDeferred, setAutoSyncDeferredState] = useState(false);
  const autoSyncDeferredRef = useRef(false);
  const deferredPollPendingRef = useRef(false);
  /** Monotonic timestamp floor to guard LWW against clock skew across collaborators */
  const maxSeenTimestampRef = useRef(0);
  /** Bumped on destructive full-state replacements or Drive disconnect to abort stale sync commits */
  const syncEpochRef = useRef(0);

  const nextMutationTimestamp = useCallback((): number => {
    const next = Math.max(Date.now(), maxSeenTimestampRef.current + 1);
    maxSeenTimestampRef.current = next;
    return next;
  }, []);
  /** Serializes all IndexedDB task writes so replaceAllTasks never races with concurrent putTask calls */
  const taskWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastCounter = useRef(0);
  const toastTimersRef = useRef<Map<number, { timerId: number; remainingMs: number; startedAt: number }>>(
    new Map(),
  );
  const toastsPausedRef = useRef(false);
  const undoStackRef = useRef<HistoryEntry[]>([]);
  const redoStackRef = useRef<HistoryEntry[]>([]);
  const historyCounterRef = useRef(0);
  const [historyVersion, setHistoryVersion] = useState(0);

  const clearHistory = useCallback(() => {
    undoStackRef.current = [];
    redoStackRef.current = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const pushHistory = useCallback((entry: Omit<HistoryEntry, 'id'>): number => {
    const id = ++historyCounterRef.current;
    undoStackRef.current = [...undoStackRef.current.slice(-(MAX_HISTORY_ENTRIES - 1)), { ...entry, id }];
    redoStackRef.current = [];
    setHistoryVersion((v) => v + 1);
    return id;
  }, []);

  const enqueueTaskWrite = useCallback((op: () => Promise<void>): Promise<void> => {
    const next = taskWriteQueueRef.current.then(op, op);
    taskWriteQueueRef.current = next.catch(() => {});
    return next;
  }, []);

  const applyTasksUpdate = useCallback((updater: (prev: Task[]) => Task[]): Task[] => {
    const next = updater(tasksRef.current);
    tasksRef.current = next;
    setTasks(next);
    return next;
  }, []);

  const applyListsUpdate = useCallback(
    (updater: (prev: TaskList[]) => TaskList[]): Promise<TaskList[]> => {
      const next = updater(listsRef.current);
      listsRef.current = next;
      setLists(next);
      return saveTaskLists(next).then(() => next);
    },
    [],
  );

  const applySyncMetaUpdate = useCallback(
    (updater: (prev: SyncMeta) => SyncMeta): Promise<SyncMeta> => {
      const next = updater(syncMetaRef.current);
      syncMetaRef.current = next;
      setSyncMeta(next);
      return saveSyncMeta(next).then(() => next);
    },
    [],
  );

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer.timerId);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearAllToasts = useCallback(() => {
    for (const timer of toastTimersRef.current.values()) {
      window.clearTimeout(timer.timerId);
    }
    toastTimersRef.current.clear();
    setToasts([]);
  }, []);

  const scheduleToastDismiss = useCallback(
    (id: number, durationMs: number) => {
      const existing = toastTimersRef.current.get(id);
      if (existing) window.clearTimeout(existing.timerId);
      if (toastsPausedRef.current) {
        toastTimersRef.current.set(id, {
          timerId: 0,
          remainingMs: durationMs,
          startedAt: Date.now(),
        });
        return;
      }
      const timerId = window.setTimeout(() => {
        toastTimersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
      toastTimersRef.current.set(id, {
        timerId,
        remainingMs: durationMs,
        startedAt: Date.now(),
      });
    },
    [],
  );

  const setToastsPaused = useCallback(
    (paused: boolean) => {
      if (toastsPausedRef.current === paused) return;
      toastsPausedRef.current = paused;
      const now = Date.now();
      if (paused) {
        for (const [id, entry] of toastTimersRef.current.entries()) {
          if (entry.timerId) window.clearTimeout(entry.timerId);
          const elapsed = now - entry.startedAt;
          toastTimersRef.current.set(id, {
            timerId: 0,
            remainingMs: Math.max(2500, entry.remainingMs - elapsed),
            startedAt: now,
          });
        }
      } else {
        for (const [id, entry] of toastTimersRef.current.entries()) {
          scheduleToastDismiss(id, entry.remainingMs);
        }
      }
    },
    [scheduleToastDismiss],
  );

  const pushToast = useCallback(
    (
      message: string,
      tone: ToastMessage['tone'] = 'info',
      options?: { action?: ToastMessage['action']; durationMs?: number },
    ) => {
      // Respect user preference to hide info/success toasts (always keep warnings & errors)
      if (settingsRef.current.hideToasts && (tone === 'info' || tone === 'success')) {
        return -1;
      }
      const id = ++toastCounter.current;
      const durationMs = options?.durationMs ?? 3600;
      setToasts((prev) => [
        ...prev.slice(-5),
        { id, message, tone, action: options?.action },
      ]);
      scheduleToastDismiss(id, durationMs);
      return id;
    },
    [scheduleToastDismiss],
  );

  // Load persisted IndexedDB data on startup
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loadedTasks, loadedSettings, loadedMeta, loadedSession, loadedLists] =
          await Promise.all([
            getAllTasks(),
            getSettings(),
            getSyncMeta(),
            getDriveSession(),
            getTaskLists(),
          ]);

        if (!active) return;

        const legacyListBehavior: ListBehaviorSettings = {
          autoArchiveCompletedRoots: loadedSettings.autoArchiveCompletedRoots,
          autoArchiveCompletedSubtasks: loadedSettings.autoArchiveCompletedSubtasks,
          reuseArchivedTasks: loadedSettings.reuseArchivedTasks,
        };

        const rawLists =
          loadedLists && loadedLists.length > 0
            ? loadedLists
            : [createDefaultTaskList(loadedMeta, legacyListBehavior)];

        // Migrate any existing lists missing per-list behavior settings from legacy global AppSettings
        let needsListSave = !loadedLists || loadedLists.length === 0;
        const initialLists = rawLists.map((l) => {
          if (l.settings) return l;
          needsListSave = true;
          return {
            ...l,
            settings: { ...legacyListBehavior },
          };
        });
        if (needsListSave) {
          await saveTaskLists(initialLists);
        }

        const resolvedActiveListId = initialLists.some((l) => l.id === loadedSettings.activeListId)
          ? loadedSettings.activeListId
          : initialLists[0].id;
        const normalizedSettings: AppSettings = {
          ...loadedSettings,
          activeListId: resolvedActiveListId,
        };

        listsRef.current = initialLists;
        setLists(initialLists);
        activeListIdRef.current = resolvedActiveListId;

        if (loadedTasks.length === 0 && !normalizedSettings.seeded) {
          const sample = createSampleTasks().map((t) => ({ ...t, listId: DEFAULT_LIST_ID }));
          const nextSettings: AppSettings = { ...normalizedSettings, seeded: true };
          await Promise.all([putTasks(sample), saveSettings(nextSettings)]);
          if (!active) return;
          tasksRef.current = sample;
          setTasks(sample);
          setSettings(nextSettings);
        } else {
          const normalizedTasks = loadedTasks.map((t) =>
            t.listId ? t : { ...t, listId: DEFAULT_LIST_ID },
          );
          const pruned = pruneOldTombstones(normalizedTasks);
          if (pruned.length !== loadedTasks.length) {
            await replaceAllTasks(pruned);
          }
          if (!active) return;
          tasksRef.current = pruned;
          setTasks(pruned);
          setSettings(normalizedSettings);
        }

        syncMetaRef.current = loadedMeta;
        setSyncMeta(loadedMeta);
        if (loadedSession) {
          setAccessToken(loadedSession);
        }
      } catch (err) {
        console.error('Failed to initialize IndexedDB:', err);
        pushToast('Could not open local database. Changes may not persist.', 'error');
      } finally {
        if (active) setLoaded(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [pushToast]);

  // Active list & derived maps/metrics (scoped to the currently selected list)
  const activeListId = useMemo(() => {
    if (lists.some((l) => l.id === settings.activeListId)) {
      return settings.activeListId;
    }
    return lists[0]?.id ?? DEFAULT_LIST_ID;
  }, [lists, settings.activeListId]);

  useEffect(() => {
    activeListIdRef.current = activeListId;
  }, [activeListId]);

  const activeList = useMemo(
    () => lists.find((l) => l.id === activeListId) ?? lists[0],
    [activeListId, lists],
  );

  const activeListSettings: ListBehaviorSettings = useMemo(
    () => ({
      ...DEFAULT_LIST_SETTINGS,
      ...activeList?.settings,
    }),
    [activeList?.settings],
  );

  const isActiveListReadOnly = activeList?.role === 'reader';

  const activeListTasks = useMemo(
    () => tasks.filter((t) => (t.listId ?? DEFAULT_LIST_ID) === activeListId),
    [activeListId, tasks],
  );

  const listTaskCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of lists) {
      const listTasks = tasks.filter((t) => (t.listId ?? DEFAULT_LIST_ID) === l.id);
      const { activeTasks: activeInList } = partitionTasksByArchive(listTasks);
      counts.set(l.id, activeInList.length);
    }
    return counts;
  }, [lists, tasks]);

  const hasAnyUnreadListUpdates = useMemo(
    () => lists.some((l) => l.id !== activeListId && l.hasUnreadUpdates),
    [activeListId, lists],
  );

  const liveMap = useMemo(() => buildLiveTaskMap(activeListTasks), [activeListTasks]);
  const { activeTasks, archivedTasks } = useMemo(
    () => partitionTasksByArchive(activeListTasks),
    [activeListTasks],
  );
  const childrenMap = useMemo(() => buildChildrenMap(activeListTasks), [activeListTasks]);
  const activeChildrenMap = useMemo(() => buildChildrenMap(activeTasks), [activeTasks]);
  const archivedChildrenMap = useMemo(() => buildChildrenMap(archivedTasks), [archivedTasks]);
  const visualStates = useMemo(() => computeAllVisualStates(activeListTasks), [activeListTasks]);
  const metrics = useMemo(() => computeGraphMetrics(activeListTasks), [activeListTasks]);

  const bumpLocalRevision = useCallback(
    async (listId: string = activeListIdRef.current) => {
      await Promise.all([
        applyListsUpdate((prev) =>
          prev.map((l) =>
            l.id === listId ? { ...l, localRevision: l.localRevision + 1 } : l,
          ),
        ),
        applySyncMetaUpdate((prev) => ({ ...prev, localRevision: prev.localRevision + 1 })),
      ]);
    },
    [applyListsUpdate, applySyncMetaUpdate],
  );

  // Tick every 15s while a Drive token exists so the countdown badge stays accurate
  // and expired tokens are promptly scrubbed from IndexedDB
  useEffect(() => {
    if (!accessToken) return;
    const checkExpiry = () => {
      const now = Date.now();
      setNowMs(now);
      if (accessToken.expiresAt <= now) {
        setAccessToken(null);
        void saveDriveSession(null);
      }
    };
    checkExpiry();
    const interval = window.setInterval(checkExpiry, 15_000);
    return () => window.clearInterval(interval);
  }, [accessToken]);

  const tokenRemainingMs = accessToken ? Math.max(0, accessToken.expiresAt - nowMs) : 0;
  const tokenMinutesLeft =
    accessToken && tokenRemainingMs > 0 ? Math.ceil(tokenRemainingMs / 60_000) : null;
  const isDriveConnected = Boolean(accessToken && tokenRemainingMs > 0);
  const hasUnsyncedChanges = useMemo(
    () =>
      syncMeta.localRevision > syncMeta.lastSyncedRevision ||
      lists.some((l) => l.localRevision > l.lastSyncedRevision),
    [lists, syncMeta.lastSyncedRevision, syncMeta.localRevision],
  );

  const syncStatus: SyncStatusKind = useMemo(() => {
    if (isSyncing) return 'syncing';
    if (syncMeta.lastError) {
      return syncMeta.lastErrorKind === 'network' ? 'network-error' : 'error';
    }
    if (accessToken) {
      if (tokenRemainingMs <= 0) return 'expired';
      if (tokenRemainingMs <= 10 * 60 * 1000) return 'expiring';
      return 'connected';
    }
    if (syncMeta.driveFileId || syncMeta.lastSyncedAt) {
      return 'expired';
    }
    return 'local';
  }, [
    accessToken,
    isSyncing,
    syncMeta.driveFileId,
    syncMeta.lastError,
    syncMeta.lastErrorKind,
    syncMeta.lastSyncedAt,
    tokenRemainingMs,
  ]);

  const restoreTaskRecords = useCallback(
    async (records: Task[], affectedListId: string, expandParentId?: string | null) => {
      if (records.length === 0) return;
      const now = nextMutationTimestamp();
      const stamped = records.map((rec) => ({
        ...rec,
        updatedAt: now,
      }));
      const byId = new Map(stamped.map((r) => [r.id, r]));
      applyTasksUpdate((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const updated = prev.map((t) => byId.get(t.id) ?? t);
        for (const rec of stamped) {
          if (!existingIds.has(rec.id)) updated.push(rec);
        }
        return updated;
      });
      await enqueueTaskWrite(() => putTasks(stamped));
      await bumpLocalRevision(affectedListId);

      if (expandParentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(expandParentId)) return prev;
          const next = new Set(prev);
          next.delete(expandParentId);
          return next;
        });
      }
    },
    [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, nextMutationTimestamp],
  );

  const canUndo = useMemo(() => {
    void historyVersion;
    return !isActiveListReadOnly && undoStackRef.current.some((e) => e.listId === activeListId);
  }, [activeListId, historyVersion, isActiveListReadOnly]);

  const canRedo = useMemo(() => {
    void historyVersion;
    return !isActiveListReadOnly && redoStackRef.current.some((e) => e.listId === activeListId);
  }, [activeListId, historyVersion, isActiveListReadOnly]);

  const undoHistoryEntryById = useCallback(
    async (entryId: number, successMessage?: string) => {
      const idx = undoStackRef.current.findIndex((e) => e.id === entryId);
      if (idx === -1) return;
      const [entry] = undoStackRef.current.splice(idx, 1);
      const ownerList = listsRef.current.find((l) => l.id === entry.listId);
      if (ownerList?.role === 'reader') {
        pushToast('This shared list is view-only.', 'warning');
        return;
      }
      await restoreTaskRecords(entry.before, entry.listId, entry.expandOnUndo);
      redoStackRef.current = [...redoStackRef.current.slice(-(MAX_HISTORY_ENTRIES - 1)), entry];
      setHistoryVersion((v) => v + 1);
      pushToast(successMessage ?? `Undid ${entry.label}.`, 'info');
    },
    [pushToast, restoreTaskRecords],
  );

  const undo = useCallback(async () => {
    const currentListId = activeListIdRef.current;
    const ownerList = listsRef.current.find((l) => l.id === currentListId);
    if (ownerList?.role === 'reader') return;

    const stack = undoStackRef.current;
    let targetIdx = -1;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].listId === currentListId) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) return;

    const [entry] = stack.splice(targetIdx, 1);
    await restoreTaskRecords(entry.before, entry.listId, entry.expandOnUndo);
    redoStackRef.current = [...redoStackRef.current.slice(-(MAX_HISTORY_ENTRIES - 1)), entry];
    setHistoryVersion((v) => v + 1);
    pushToast(`Undid ${entry.label}.`, 'info');
  }, [pushToast, restoreTaskRecords]);

  const redo = useCallback(async () => {
    const currentListId = activeListIdRef.current;
    const ownerList = listsRef.current.find((l) => l.id === currentListId);
    if (ownerList?.role === 'reader') return;

    const stack = redoStackRef.current;
    let targetIdx = -1;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i].listId === currentListId) {
        targetIdx = i;
        break;
      }
    }
    if (targetIdx === -1) return;

    const [entry] = stack.splice(targetIdx, 1);
    await restoreTaskRecords(entry.after, entry.listId, entry.expandOnRedo);
    undoStackRef.current = [...undoStackRef.current.slice(-(MAX_HISTORY_ENTRIES - 1)), entry];
    setHistoryVersion((v) => v + 1);
    pushToast(`Redid ${entry.label}.`, 'info');
  }, [pushToast, restoreTaskRecords]);

  // Task CRUD
  const createTask = useCallback(
    async (input: TaskInput): Promise<Task> => {
      const targetListId = activeListIdRef.current;
      const targetList = listsRef.current.find((l) => l.id === targetListId);
      if (targetList?.role === 'reader') {
        pushToast('This shared list is view-only.', 'warning');
        throw new Error('Read-only list');
      }
      const now = nextMutationTimestamp();
      let sortOrder: number | undefined;
      if (input.insertAt === 'top') {
        const siblings = tasksRef.current.filter(
          (t) =>
            t.deletedAt === null &&
            t.archivedAt == null &&
            (t.listId ?? DEFAULT_LIST_ID) === targetListId &&
            t.parentId === input.parentId,
        );
        if (siblings.length > 0) {
          let minOrder = Infinity;
          for (const s of siblings) {
            const ord = s.sortOrder ?? s.createdAt;
            if (ord < minOrder) minOrder = ord;
          }
          sortOrder = minOrder - 1000;
        }
      }
      const newTask: Task = {
        id: generateId(),
        listId: targetListId,
        parentId: input.parentId,
        title: input.title.trim().slice(0, MAX_TITLE_LENGTH),
        notes: input.notes?.trim().slice(0, MAX_NOTES_LENGTH) || undefined,
        completed: false,
        priority: input.priority,
        dueDate: input.dueDate || null,
        assigneeEmail: input.assigneeEmail ? input.assigneeEmail.trim().toLowerCase() : null,
        ...(sortOrder !== undefined ? { sortOrder } : {}),
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        archivedAt: null,
        openCount: 1,
        closedCount: 0,
        lastClosedAt: null,
        deletedAt: null,
      };

      applyTasksUpdate((prev) => [...prev, newTask]);
      await enqueueTaskWrite(() => putTask(newTask));
      await bumpLocalRevision(targetListId);
      pushHistory({
        listId: targetListId,
        label: `create “${truncateTitle(newTask.title, 28)}”`,
        before: [toScrubbedTombstone(newTask, now)],
        after: [newTask],
        expandOnRedo: newTask.parentId,
      });

      // Auto-expand parent so the newly created subtask is immediately visible
      if (newTask.parentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(newTask.parentId!)) return prev;
          const next = new Set(prev);
          next.delete(newTask.parentId!);
          return next;
        });
      }

      // Track anonymous creation metrics (view + hierarchy level + Markdown notes)
      const createEvent =
        settings.viewMode === 'graph'
          ? newTask.parentId
            ? 'task/created/graph/subtask'
            : 'task/created/graph/root'
          : newTask.parentId
            ? 'task/created/list/subtask'
            : 'task/created/list/root';
      trackEvent(createEvent);
      if (newTask.notes) {
        const md = summarizeMarkdownNotes(newTask.notes);
        if (md.hasLinks || md.hasImages) {
          trackEvent('task/notes-with-markdown');
        }
      }

      return newTask;
    },
    [
      applyTasksUpdate,
      bumpLocalRevision,
      enqueueTaskWrite,
      nextMutationTimestamp,
      pushHistory,
      pushToast,
      settings.viewMode,
    ],
  );

  const updateTaskInternal = useCallback(
    async (
      taskId: string,
      patch: Partial<Omit<Task, 'id' | 'createdAt'>>,
      options?: { recordHistory?: boolean; historyLabel?: string },
    ): Promise<{ existing: Task; updated: Task; historyId: number | null } | null> => {
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      const existing = currentLiveMap.get(taskId);
      if (!existing) return null;

      const ownerListId = existing.listId ?? activeListIdRef.current;
      const ownerList = listsRef.current.find((l) => l.id === ownerListId);
      if (ownerList?.role === 'reader') {
        pushToast('This shared list is view-only.', 'warning');
        return null;
      }

      if (
        patch.parentId !== undefined &&
        wouldCreateCycle(taskId, patch.parentId, currentLiveMap)
      ) {
        pushToast('Cannot move a task inside its own subtask.', 'warning');
        return null;
      }

      const updated: Task = {
        ...existing,
        ...patch,
        title:
          patch.title !== undefined
            ? patch.title.trim().slice(0, MAX_TITLE_LENGTH)
            : existing.title,
        notes:
          patch.notes !== undefined
            ? patch.notes.trim().slice(0, MAX_NOTES_LENGTH) || undefined
            : existing.notes,
        assigneeEmail:
          patch.assigneeEmail !== undefined
            ? patch.assigneeEmail
              ? patch.assigneeEmail.trim().toLowerCase()
              : null
            : (existing.assigneeEmail ?? null),
        archivedAt:
          patch.archivedAt !== undefined ? patch.archivedAt : (existing.archivedAt ?? null),
        updatedAt: nextMutationTimestamp(),
      };

      applyTasksUpdate((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      await enqueueTaskWrite(() => putTask(updated));
      await bumpLocalRevision(ownerListId);

      let historyId: number | null = null;
      if (options?.recordHistory !== false) {
        historyId = pushHistory({
          listId: ownerListId,
          label: options?.historyLabel ?? `edit “${truncateTitle(updated.title, 28)}”`,
          before: [{ ...existing }],
          after: [{ ...updated }],
          expandOnUndo: existing.parentId,
          expandOnRedo: updated.parentId,
        });
      }

      return { existing, updated, historyId };
    },
    [
      applyTasksUpdate,
      bumpLocalRevision,
      enqueueTaskWrite,
      nextMutationTimestamp,
      pushHistory,
      pushToast,
    ],
  );

  const updateTask = useCallback(
    async (taskId: string, patch: Partial<Omit<Task, 'id' | 'createdAt'>>) => {
      const res = await updateTaskInternal(taskId, patch, { recordHistory: true });
      if (res && patch.notes !== undefined && res.updated.notes !== res.existing.notes && res.updated.notes) {
        const md = summarizeMarkdownNotes(res.updated.notes);
        if (md.hasLinks || md.hasImages) {
          trackEvent('task/notes-with-markdown');
        }
      }
    },
    [updateTaskInternal],
  );

  const toggleTaskCompleted = useCallback(
    async (taskId: string) => {
      const existing = liveMap.get(taskId);
      if (!existing) return;
      const nextCompleted = !existing.completed;
      const now = Date.now();
      const ownerList = listsRef.current.find(
        (l) => l.id === (existing.listId ?? activeListIdRef.current),
      );
      const listBehavior: ListBehaviorSettings = {
        ...DEFAULT_LIST_SETTINGS,
        ...ownerList?.settings,
      };
      const shouldAutoArchive =
        nextCompleted &&
        (existing.parentId === null
          ? listBehavior.autoArchiveCompletedRoots
          : listBehavior.autoArchiveCompletedSubtasks);
      const prevClosedCount = existing.closedCount ?? 0;
      const shortTitle = truncateTitle(existing.title, 36);

      const res = await updateTaskInternal(
        taskId,
        {
          completed: nextCompleted,
          completedAt: nextCompleted ? now : null,
          archivedAt: shouldAutoArchive ? now : null,
          ...(shouldAutoArchive
            ? {
                closedCount: prevClosedCount + 1,
                lastClosedAt: now,
              }
            : {}),
        },
        {
          recordHistory: true,
          historyLabel: shouldAutoArchive
            ? `archive “${truncateTitle(existing.title, 28)}”`
            : nextCompleted
              ? `complete “${truncateTitle(existing.title, 28)}”`
              : `reopen “${truncateTitle(existing.title, 28)}”`,
        },
      );
      if (!res) return;

      if (shouldAutoArchive) {
        let toastId: number | null = null;
        const entryId = res.historyId;
        toastId = pushToast(`Archived “${shortTitle}”.`, 'info', {
          durationMs: 8000,
          action: {
            label: 'Undo',
            onClick: () => {
              if (toastId !== null) dismissToast(toastId);
              if (entryId !== null) {
                void undoHistoryEntryById(entryId, 'Task restored.');
              }
            },
          },
        });
      }

      if (nextCompleted) {
        trackEvent('task/completed');
      }
    },
    [
      dismissToast,
      liveMap,
      pushToast,
      undoHistoryEntryById,
      updateTaskInternal,
    ],
  );

  const archiveTask = useCallback(
    async (taskId: string) => {
      const existing = liveMap.get(taskId);
      if (!existing || existing.archivedAt != null) return;
      const now = Date.now();
      const prevClosedCount = existing.closedCount ?? 0;
      const res = await updateTaskInternal(
        taskId,
        {
          archivedAt: now,
          closedCount: prevClosedCount + 1,
          lastClosedAt: now,
        },
        {
          recordHistory: true,
          historyLabel: `archive “${truncateTitle(existing.title, 28)}”`,
        },
      );
      if (!res) return;

      const shortTitle = truncateTitle(existing.title, 36);
      let toastId: number | null = null;
      const entryId = res.historyId;
      toastId = pushToast(`Archived “${shortTitle}”.`, 'info', {
        durationMs: 8000,
        action: {
          label: 'Undo',
          onClick: () => {
            if (toastId !== null) dismissToast(toastId);
            if (entryId !== null) {
              void undoHistoryEntryById(entryId, 'Task restored.');
            }
          },
        },
      });
    },
    [dismissToast, liveMap, pushToast, undoHistoryEntryById, updateTaskInternal],
  );

  const unarchiveTask = useCallback(
    async (taskId: string) => {
      const existing = liveMap.get(taskId);
      if (!existing) return;
      const prevOpenCount = existing.openCount ?? 1;
      const res = await updateTaskInternal(
        taskId,
        {
          archivedAt: null,
          completed: false,
          completedAt: null,
          openCount: prevOpenCount + 1,
          ...(existing.closedCount === undefined && existing.archivedAt != null
            ? { closedCount: 1, lastClosedAt: existing.lastClosedAt ?? existing.archivedAt }
            : {}),
        },
        {
          recordHistory: true,
          historyLabel: `restore “${truncateTitle(existing.title, 28)}”`,
        },
      );
      if (!res) return;
      if (existing.parentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(existing.parentId!)) return prev;
          const next = new Set(prev);
          next.delete(existing.parentId!);
          return next;
        });
      }
      const shortTitle = truncateTitle(existing.title, 36);
      pushToast(`Restored “${shortTitle}”.`, 'success');
    },
    [liveMap, pushToast, updateTaskInternal],
  );

  /**
   * Reopen an archived task in place (preserving its identity, notes, priority, and counters)
   * while clearing its old due date by default and keeping its subtasks archived.
   */
  const reuseArchivedTask = useCallback(
    async (taskId: string, overrides?: Partial<TaskInput>): Promise<Task | null> => {
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      const existing = currentLiveMap.get(taskId);
      if (!existing) return null;

      const targetListId = existing.listId ?? activeListIdRef.current;
      const ownerList = listsRef.current.find((l) => l.id === targetListId);
      if (ownerList?.role === 'reader') {
        pushToast('This shared list is view-only.', 'warning');
        return null;
      }

      let targetParentId =
        overrides?.parentId !== undefined ? overrides.parentId : existing.parentId;
      if (targetParentId !== null && wouldCreateCycle(taskId, targetParentId, currentLiveMap)) {
        targetParentId = null;
      }

      const now = nextMutationTimestamp();
      const reopened: Task = {
        ...existing,
        parentId: targetParentId,
        title:
          overrides?.title !== undefined
            ? overrides.title.trim().slice(0, MAX_TITLE_LENGTH)
            : existing.title,
        notes:
          overrides?.notes !== undefined
            ? overrides.notes.trim().slice(0, MAX_NOTES_LENGTH) || undefined
            : existing.notes,
        priority: overrides?.priority !== undefined ? overrides.priority : existing.priority,
        dueDate: overrides?.dueDate !== undefined ? overrides.dueDate || null : null,
        assigneeEmail:
          overrides?.assigneeEmail !== undefined
            ? overrides.assigneeEmail
              ? overrides.assigneeEmail.trim().toLowerCase()
              : null
            : (existing.assigneeEmail ?? null),
        completed: false,
        completedAt: null,
        archivedAt: null,
        openCount: (existing.openCount ?? 1) + 1,
        closedCount: existing.closedCount ?? (existing.archivedAt != null ? 1 : 0),
        lastClosedAt: existing.lastClosedAt ?? existing.archivedAt ?? null,
        updatedAt: now,
      };

      // Keep any implicitly-archived direct subtasks archived so only the selected task reopens
      const childArchiveStamp = existing.archivedAt ?? now;
      const previousRecords: Task[] = [{ ...existing }];
      const updatedRecords: Task[] = [reopened];
      for (const candidate of currentLiveMap.values()) {
        if (candidate.parentId === taskId && candidate.archivedAt == null) {
          previousRecords.push({ ...candidate });
          updatedRecords.push({
            ...candidate,
            archivedAt: childArchiveStamp,
            updatedAt: now,
          });
        }
      }

      const byId = new Map(updatedRecords.map((r) => [r.id, r]));
      applyTasksUpdate((prev) => prev.map((t) => byId.get(t.id) ?? t));
      await enqueueTaskWrite(() => putTasks(updatedRecords));
      await bumpLocalRevision(targetListId);
      pushHistory({
        listId: targetListId,
        label: `reopen “${truncateTitle(reopened.title, 28)}”`,
        before: previousRecords,
        after: updatedRecords,
        expandOnRedo: targetParentId,
      });

      if (targetParentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(targetParentId!)) return prev;
          const next = new Set(prev);
          next.delete(targetParentId!);
          return next;
        });
      }

      const shortTitle = truncateTitle(reopened.title, 36);
      pushToast(`Reopened “${shortTitle}”.`, 'success');
      trackEvent('task/reopened-archived');
      return reopened;
    },
    [
      applyTasksUpdate,
      bumpLocalRevision,
      enqueueTaskWrite,
      nextMutationTimestamp,
      pushHistory,
      pushToast,
    ],
  );

  const reparentTask = useCallback(
    async (taskId: string, newParentId: string | null) => {
      const existing = liveMap.get(taskId);
      if (!existing || existing.parentId === newParentId) return;
      if (wouldCreateCycle(taskId, newParentId, liveMap)) {
        pushToast('Cannot move a task inside its own subtask.', 'warning');
        return;
      }
      const targetParent = newParentId ? liveMap.get(newParentId) : null;
      const shortTask = truncateTitle(existing.title, 28);
      const shortParent = targetParent ? truncateTitle(targetParent.title, 28) : null;

      const res = await updateTaskInternal(
        taskId,
        { parentId: newParentId },
        {
          recordHistory: true,
          historyLabel: `move “${shortTask}”`,
        },
      );
      if (!res) return;

      if (newParentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(newParentId)) return prev;
          const next = new Set(prev);
          next.delete(newParentId);
          return next;
        });
      }

      let toastId: number | null = null;
      const entryId = res.historyId;
      const message = shortParent
        ? `Moved “${shortTask}” under “${shortParent}”.`
        : `Moved “${shortTask}” to root.`;
      toastId = pushToast(message, 'info', {
        durationMs: 8000,
        action: {
          label: 'Undo',
          onClick: () => {
            if (toastId !== null) dismissToast(toastId);
            if (entryId !== null) {
              void undoHistoryEntryById(entryId, `Moved “${shortTask}” back.`);
            }
          },
        },
      });
      trackEvent(
        settings.viewMode === 'graph' ? 'task/reparented/graph' : 'task/reparented/list',
      );
    },
    [
      dismissToast,
      liveMap,
      pushToast,
      settings.viewMode,
      undoHistoryEntryById,
      updateTaskInternal,
    ],
  );

  /**
   * Persist manual sibling ordering (and optional reparenting) within the task's
   * priority & dueDate group so the user's chosen order survives reloads, view switches, and sync.
   */
  const reorderTask = useCallback(
    async (taskId: string, newParentId: string | null, orderedGroupIds: string[]) => {
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      const existing = currentLiveMap.get(taskId);
      if (!existing) return;

      const ownerListId = existing.listId ?? activeListIdRef.current;
      const ownerList = listsRef.current.find((l) => l.id === ownerListId);
      if (ownerList?.role === 'reader') {
        pushToast('This shared list is view-only.', 'warning');
        return;
      }

      if (wouldCreateCycle(taskId, newParentId, currentLiveMap)) {
        pushToast('Cannot move a task inside its own subtask.', 'warning');
        return;
      }

      const parentChanged = existing.parentId !== newParentId;
      const now = nextMutationTimestamp();

      // Re-index all tasks in the same (priority, dueDate) sibling group cleanly with 1000-unit steps
      const previousRecords: Task[] = [];
      const updatedRecords: Task[] = [];
      const seenIds = new Set<string>();
      let orderCursor = 1000;

      for (const id of orderedGroupIds) {
        if (seenIds.has(id)) continue;
        seenIds.add(id);
        const rec = currentLiveMap.get(id);
        if (!rec) continue;
        const nextParent = id === taskId ? newParentId : rec.parentId;
        const nextOrder = orderCursor;
        orderCursor += 1000;
        if (rec.parentId !== nextParent || rec.sortOrder !== nextOrder) {
          previousRecords.push({ ...rec });
          updatedRecords.push({
            ...rec,
            parentId: nextParent,
            sortOrder: nextOrder,
            updatedAt: now,
          });
        }
      }

      if (updatedRecords.length === 0) return;

      const byId = new Map(updatedRecords.map((r) => [r.id, r]));
      applyTasksUpdate((prev) => prev.map((t) => byId.get(t.id) ?? t));
      await enqueueTaskWrite(() => putTasks(updatedRecords));
      await bumpLocalRevision(ownerListId);

      const shortTask = truncateTitle(existing.title, 28);
      const entryId = pushHistory({
        listId: ownerListId,
        label: parentChanged ? `move “${shortTask}”` : `reorder “${shortTask}”`,
        before: previousRecords,
        after: updatedRecords,
        expandOnUndo: existing.parentId,
        expandOnRedo: newParentId,
      });

      if (newParentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(newParentId)) return prev;
          const next = new Set(prev);
          next.delete(newParentId);
          return next;
        });
      }

      if (parentChanged) {
        const targetParent = newParentId ? currentLiveMap.get(newParentId) : null;
        const shortParent = targetParent ? truncateTitle(targetParent.title, 28) : null;
        const message = shortParent
          ? `Moved “${shortTask}” under “${shortParent}”.`
          : `Moved “${shortTask}” to root.`;
        let toastId: number | null = null;
        toastId = pushToast(message, 'info', {
          durationMs: 8000,
          action: {
            label: 'Undo',
            onClick: () => {
              if (toastId !== null) dismissToast(toastId);
              void undoHistoryEntryById(entryId, `Moved “${shortTask}” back.`);
            },
          },
        });
        trackEvent(
          settingsRef.current.viewMode === 'graph'
            ? 'task/reparented/graph'
            : 'task/reparented/list',
        );
      }
    },
    [
      applyTasksUpdate,
      bumpLocalRevision,
      dismissToast,
      enqueueTaskWrite,
      nextMutationTimestamp,
      pushHistory,
      pushToast,
      undoHistoryEntryById,
    ],
  );

  const deleteTaskWithStrategy = useCallback(
    async (taskId: string, strategy: DeleteSubtreeStrategy['mode']) => {
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      const currentChildrenMap = buildChildrenMap(tasksRef.current);
      const target = currentLiveMap.get(taskId);
      if (!target) return;

      const ownerList = listsRef.current.find(
        (l) => l.id === (target.listId ?? activeListIdRef.current),
      );
      if (ownerList?.role === 'reader') {
        pushToast('This shared list is view-only.', 'warning');
        return;
      }

      const now = nextMutationTimestamp();
      const updatedRecords: Task[] = [];
      const previousRecords: Task[] = [];

      // Soft-delete target with scrubbed tombstone (preserves sync safety without retaining PII)
      previousRecords.push({ ...target });
      updatedRecords.push(toScrubbedTombstone(target, now));

      const directChildrenCount = (currentChildrenMap.get(taskId) ?? []).length;
      if (directChildrenCount === 0) {
        trackEvent('task/deleted/single');
      } else if (strategy === 'promote') {
        trackEvent('task/deleted/promote');
      } else {
        trackEvent('task/deleted/cascade');
      }

      if (strategy === 'cascade') {
        const descendants = getDescendantIds(taskId, currentChildrenMap);
        for (const descId of descendants) {
          const d = currentLiveMap.get(descId);
          if (d) {
            previousRecords.push({ ...d });
            updatedRecords.push(toScrubbedTombstone(d, now));
          }
        }
      } else {
        // Promote direct children to the deleted task's parent
        const directChildren = currentChildrenMap.get(taskId) ?? [];
        for (const child of directChildren) {
          previousRecords.push({ ...child });
          updatedRecords.push({
            ...child,
            parentId: target.parentId,
            updatedAt: now,
          });
        }
      }

      const byId = new Map(updatedRecords.map((r) => [r.id, r]));
      const affectedListId = target.listId ?? activeListIdRef.current;
      applyTasksUpdate((prev) => prev.map((t) => byId.get(t.id) ?? t));
      await enqueueTaskWrite(() => putTasks(updatedRecords));
      await bumpLocalRevision(affectedListId);

      const entryId = pushHistory({
        listId: affectedListId,
        label: `delete “${truncateTitle(target.title, 28)}”`,
        before: previousRecords,
        after: updatedRecords,
        expandOnUndo: target.parentId,
      });

      let toastId: number | null = null;
      const undoAction: ToastMessage['action'] = {
        label: 'Undo',
        onClick: () => {
          if (toastId !== null) dismissToast(toastId);
          void undoHistoryEntryById(
            entryId,
            previousRecords.length > 1
              ? `Restored ${previousRecords.length} tasks.`
              : 'Task restored.',
          );
        },
      };

      if (strategy === 'cascade') {
        const count = updatedRecords.length;
        toastId = pushToast(
          count > 1
            ? `Deleted task and ${count - 1} subtask${count - 1 === 1 ? '' : 's'}.`
            : 'Task deleted.',
          'info',
          { action: undoAction, durationMs: 8000 },
        );
      } else {
        const promotedCount = (currentChildrenMap.get(taskId) ?? []).length;
        toastId = pushToast(
          promotedCount > 0
            ? `Task deleted. Promoted ${promotedCount} subtask${promotedCount === 1 ? '' : 's'}.`
            : 'Task deleted.',
          'info',
          { action: undoAction, durationMs: 8000 },
        );
      }
    },
    [
      applyTasksUpdate,
      bumpLocalRevision,
      dismissToast,
      enqueueTaskWrite,
      nextMutationTimestamp,
      pushHistory,
      pushToast,
      undoHistoryEntryById,
    ],
  );

  // Collapse / Expand
  const toggleCollapse = useCallback((taskId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  const collapseAllParents = useCallback(() => {
    const next = new Set<string>();
    for (const [parentId, kids] of childrenMap.entries()) {
      if (parentId !== null && kids.length > 0) {
        next.add(parentId);
      }
    }
    setCollapsedIds(next);
  }, [childrenMap]);

  // Settings
  const setViewMode = useCallback(
    async (mode: ViewMode) => {
      if (mode === settings.viewMode) return;
      const next = { ...settings, viewMode: mode };
      setSettings(next);
      await saveSettings(next);
      trackEvent(mode === 'graph' ? 'view/switched/graph' : 'view/switched/list');
    },
    [settings],
  );

  // Sync theme class on <html>, mirror in localStorage, and update mobile theme-color meta tag
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', isDark ? '#0f172a' : '#ffffff');
    }
    try {
      localStorage.setItem('taskgraph-theme', settings.theme);
    } catch {
      // ignore storage errors
    }
  }, [settings.theme]);

  const setTheme = useCallback(
    async (theme: ThemeMode) => {
      const next = { ...settings, theme };
      setSettings(next);
      await saveSettings(next);
    },
    [settings],
  );

  const toggleTheme = useCallback(async () => {
    const nextTheme: ThemeMode = settings.theme === 'dark' ? 'light' : 'dark';
    await setTheme(nextTheme);
  }, [setTheme, settings.theme]);

  const setFabPosition = useCallback(
    async (fabPosition: FabPosition) => {
      const next = { ...settings, fabPosition };
      setSettings(next);
      await saveSettings(next);
    },
    [settings],
  );

  const toggleHideToasts = useCallback(async () => {
    const nextHide = !settings.hideToasts;
    const next = { ...settings, hideToasts: nextHide };
    setSettings(next);
    await saveSettings(next);
    if (nextHide) {
      clearAllToasts();
    }
  }, [clearAllToasts, settings]);

  const toggleShakeToReportBug = useCallback(async () => {
    const enabling = !settings.shakeToReportBug;
    if (enabling) {
      const granted = await requestShakePermission();
      if (!granted) {
        pushToast(
          'Motion sensor permission was denied. Enable motion access in your browser settings to use Shake to Report.',
          'warning',
          { durationMs: 6000 },
        );
        return;
      }
    }
    const next = { ...settings, shakeToReportBug: enabling };
    setSettings(next);
    await saveSettings(next);
  }, [pushToast, settings]);

  const toggleAutoArchiveCompletedRoots = useCallback(async () => {
    const next = {
      ...settings,
      autoArchiveCompletedRoots: !settings.autoArchiveCompletedRoots,
    };
    setSettings(next);
    await saveSettings(next);
  }, [settings]);

  const toggleAutoArchiveCompletedSubtasks = useCallback(async () => {
    const next = {
      ...settings,
      autoArchiveCompletedSubtasks: !settings.autoArchiveCompletedSubtasks,
    };
    setSettings(next);
    await saveSettings(next);
  }, [settings]);

  const toggleReuseArchivedTasks = useCallback(async () => {
    const next = {
      ...settings,
      reuseArchivedTasks: !settings.reuseArchivedTasks,
    };
    setSettings(next);
    await saveSettings(next);
  }, [settings]);

  const toggleAutoSync = useCallback(async () => {
    const next = { ...settings, autoSyncEnabled: !settings.autoSyncEnabled };
    setSettings(next);
    await saveSettings(next);
  }, [settings]);

  const setSyncIntervalSeconds = useCallback(
    async (seconds: number) => {
      const clamped = Math.min(3600, Math.max(5, Math.round(seconds)));
      const next = { ...settings, syncIntervalSeconds: clamped };
      setSettings(next);
      await saveSettings(next);
    },
    [settings],
  );

  const toggleAnalytics = useCallback(async () => {
    const next = { ...settings, analyticsEnabled: !settings.analyticsEnabled };
    setSettings(next);
    await saveSettings(next);
  }, [settings]);

  // Verify that the Google token belongs to the linked account (preventing accidental wrong-account syncs)
  const verifyAndBindDriveAccount = useCallback(
    async (
      token: string,
      currentMeta: SyncMeta,
    ): Promise<Partial<SyncMeta>> => {
      const profile = await fetchDriveUserProfile(token);
      if (!profile) return {};

      if (
        currentMeta.connectedEmail &&
        profile.email.toLowerCase() !== currentMeta.connectedEmail.toLowerCase()
      ) {
        revokeGoogleAccessToken(token);
        throw new Error(
          `Wrong Google account (${profile.email}). This device is linked to ${currentMeta.connectedEmail}. Pick ${currentMeta.connectedEmail} or Disconnect first to switch accounts.`,
        );
      }

      return {
        connectedEmail: profile.email,
        connectedName: profile.name,
        connectedPicture: profile.picture,
      };
    },
    [],
  );

  const hasScope = (scopes: string[] | undefined, required: string): boolean => {
    if (!scopes || scopes.length === 0) return required === DRIVE_APPDATA_SCOPE;
    return scopes.includes(required);
  };

  /**
   * Ensure a valid Google access token, incrementally requesting `drive.file`
   * only when the user creates, shares, joins, or already has a shared Drive list.
   */
  const ensureDriveToken = useCallback(
    async (opts?: { requireFileScope?: boolean; prompt?: '' | 'consent' }): Promise<{
      token: string;
      profilePatch: Partial<SyncMeta>;
      scopes: string[];
    }> => {
      const needsFileScope =
        Boolean(opts?.requireFileScope) ||
        listsRef.current.some((l) => l.syncMode === 'shared-drive');
      const requestedScopes = needsFileScope
        ? [DRIVE_APPDATA_SCOPE, DRIVE_FILE_SCOPE]
        : [DRIVE_APPDATA_SCOPE];

      const validExisting =
        accessToken &&
        accessToken.expiresAt > Date.now() &&
        (!needsFileScope || hasScope(accessToken.scopes, DRIVE_FILE_SCOPE)) &&
        opts?.prompt !== 'consent';

      if (validExisting && accessToken) {
        let profilePatch: Partial<SyncMeta> = {};
        if (!syncMetaRef.current.connectedEmail) {
          profilePatch = await verifyAndBindDriveAccount(accessToken.token, syncMetaRef.current);
        }
        return {
          token: accessToken.token,
          profilePatch,
          scopes: accessToken.scopes ?? [DRIVE_APPDATA_SCOPE],
        };
      }

      const metaBeforeAuth = syncMetaRef.current;
      const res = await requestGoogleAccessToken(
        opts?.prompt ?? '',
        metaBeforeAuth.connectedEmail,
        requestedScopes,
      );
      const profilePatch = await verifyAndBindDriveAccount(res.accessToken, metaBeforeAuth);
      const nextSession = {
        token: res.accessToken,
        expiresAt: res.expiresAt,
        scopes: res.scopes,
      };
      setAccessToken(nextSession);
      await saveDriveSession(nextSession);
      setNowMs(Date.now());
      if (Object.keys(profilePatch).length > 0) {
        await applySyncMetaUpdate((prev) => ({ ...prev, ...profilePatch }));
      }
      return { token: res.accessToken, profilePatch, scopes: res.scopes };
    },
    [accessToken, applySyncMetaUpdate, verifyAndBindDriveAccount],
  );

  // List Management CRUD
  const selectList = useCallback(
    async (listId: string) => {
      if (!listsRef.current.some((l) => l.id === listId)) return;
      const changed = activeListIdRef.current !== listId;
      activeListIdRef.current = listId;
      const nextSettings: AppSettings = { ...settings, activeListId: listId };
      setSettings(nextSettings);
      await saveSettings(nextSettings);
      if (changed) {
        trackEvent('list/switched');
      }
      // Clear unread indicator when opening the list
      if (listsRef.current.some((l) => l.id === listId && l.hasUnreadUpdates)) {
        await applyListsUpdate((prev) =>
          prev.map((l) => (l.id === listId ? { ...l, hasUnreadUpdates: false } : l)),
        );
      }
    },
    [applyListsUpdate, settings],
  );

  const createList = useCallback(
    async (input: {
      name: string;
      settings?: ListBehaviorSettings;
      shareWithDrive?: boolean;
      sharedWith?: string[];
    }): Promise<TaskList> => {
      const now = Date.now();
      const trimmedName = input.name.trim().slice(0, 60) || 'Untitled List';
      const resolvedSettings: ListBehaviorSettings = {
        ...DEFAULT_LIST_SETTINGS,
        ...input.settings,
      };
      const cleanedEmails = Array.from(
        new Set(
          (input.sharedWith ?? [])
            .map((e) => e.trim().toLowerCase())
            .filter((e) => e.length > 0),
        ),
      );
      const listId = generateId();

      // Phase 2: Live shared list creation in Google Drive (`drive.file`)
      if (input.shareWithDrive) {
        if (!isGoogleSyncConfigured()) {
          throw new Error('Google Drive sync is not configured for this build.');
        }
        const { token } = await ensureDriveToken({ requireFileScope: true });
        const snapshot: DbSnapshot = {
          version: 1,
          listId,
          listName: trimmedName,
          listSettings: resolvedSettings,
          exportedAt: now,
          tasks: [],
        };
        const created = await createSharedDriveListFile(token, snapshot, trimmedName);

        const failedEmails: string[] = [];
        for (const email of cleanedEmails) {
          try {
            await shareDriveFileWithEmail(token, created.fileId, email, 'writer');
          } catch {
            failedEmails.push(email);
          }
        }

        let collaborators = undefined;
        try {
          const access = await fetchDriveFileAccess(
            token,
            created.fileId,
            syncMetaRef.current.connectedEmail,
          );
          collaborators = access.collaborators;
        } catch {
          // Best-effort initial collaborator fetch
        }

        const sharedList: TaskList = {
          id: listId,
          name: trimmedName,
          createdAt: now,
          updatedAt: now,
          role: 'owner',
          syncMode: 'shared-drive',
          settings: resolvedSettings,
          driveFileId: created.fileId,
          driveEtag: created.etag,
          lastSyncedAt: now,
          localRevision: 0,
          lastSyncedRevision: 0,
          hasUnreadUpdates: false,
          sharedWith: cleanedEmails.filter((e) => !failedEmails.includes(e)),
          collaborators,
        };

        await applyListsUpdate((prev) => [...prev, sharedList]);
        activeListIdRef.current = sharedList.id;
        const nextSettings: AppSettings = { ...settings, activeListId: sharedList.id };
        setSettings(nextSettings);
        await saveSettings(nextSettings);

        if (failedEmails.length > 0) {
          pushToast(
            `Created “${trimmedName}”, but could not invite: ${failedEmails.join(', ')}.`,
            'warning',
            { durationMs: 6000 },
          );
        } else {
          pushToast(
            cleanedEmails.length > 0
              ? `Created & shared “${trimmedName}” with ${cleanedEmails.length} ${cleanedEmails.length === 1 ? 'person' : 'people'}.`
              : `Created shared Drive list “${trimmedName}”.`,
            'success',
          );
        }
        trackEvent('list/created/shared');
        if (cleanedEmails.length > failedEmails.length) {
          trackEvent('list/shared-invite');
        }
        if (resolvedSettings.autoArchiveCompletedSubtasks) {
          trackEvent('list/behavior/subtask-archive-on');
        }
        if (resolvedSettings.reuseArchivedTasks) {
          trackEvent('list/behavior/reuse-archived-on');
        }
        return sharedList;
      }

      const newList: TaskList = {
        id: listId,
        name: trimmedName,
        createdAt: now,
        updatedAt: now,
        role: 'owner',
        syncMode: 'personal-drive',
        settings: resolvedSettings,
        driveFileId: null,
        driveEtag: null,
        lastSyncedAt: null,
        localRevision: 1,
        lastSyncedRevision: 0,
        hasUnreadUpdates: false,
      };

      await applyListsUpdate((prev) => [...prev, newList]);
      activeListIdRef.current = newList.id;
      const nextSettings: AppSettings = { ...settings, activeListId: newList.id };
      setSettings(nextSettings);
      await saveSettings(nextSettings);
      await applySyncMetaUpdate((prev) => ({ ...prev, localRevision: prev.localRevision + 1 }));
      pushToast(`Created list “${trimmedName}”.`, 'success');
      trackEvent('list/created/personal');
      if (resolvedSettings.autoArchiveCompletedSubtasks) {
        trackEvent('list/behavior/subtask-archive-on');
      }
      if (resolvedSettings.reuseArchivedTasks) {
        trackEvent('list/behavior/reuse-archived-on');
      }
      return newList;
    },
    [applyListsUpdate, applySyncMetaUpdate, ensureDriveToken, pushToast, settings],
  );

  const shareListWithEmail = useCallback(
    async (listId: string, email: string, role: 'writer' | 'reader' = 'writer') => {
      if (listId === DEFAULT_LIST_ID) {
        pushToast(
          'Your Personal list cannot be shared. Create a new list to share with others.',
          'warning',
        );
        return;
      }
      const target = listsRef.current.find((l) => l.id === listId);
      if (!target || target.role !== 'owner') {
        pushToast('Only the list owner can invite collaborators.', 'warning');
        return;
      }
      if (!isGoogleSyncConfigured()) {
        pushToast('Google Drive sync is not configured for this build.', 'warning');
        return;
      }

      const cleanedEmail = email.trim().toLowerCase();
      const { token } = await ensureDriveToken({ requireFileScope: true });
      let fileId = target.driveFileId;
      let etag = target.driveEtag;

      // Convert personal list -> shared Drive list on first share
      if (target.syncMode !== 'shared-drive' || !fileId) {
        const listTasks = tasksRef.current.filter(
          (t) => (t.listId ?? DEFAULT_LIST_ID) === listId,
        );
        const snapshot: DbSnapshot = {
          version: 1,
          listId: target.id,
          listName: target.name,
          listSettings: { ...DEFAULT_LIST_SETTINGS, ...target.settings },
          exportedAt: Date.now(),
          tasks: pruneOldTombstones(listTasks),
        };
        const created = await createSharedDriveListFile(token, snapshot, target.name);
        fileId = created.fileId;
        etag = created.etag;
      }

      await shareDriveFileWithEmail(token, fileId, cleanedEmail, role);
      const access = await fetchDriveFileAccess(token, fileId, syncMetaRef.current.connectedEmail);

      await applyListsUpdate((prev) =>
        prev.map((l) =>
          l.id === listId
            ? {
                ...l,
                syncMode: 'shared-drive',
                driveFileId: fileId,
                driveEtag: etag,
                lastSyncedAt: Date.now(),
                sharedWith: Array.from(new Set([...(l.sharedWith ?? []), cleanedEmail])),
                collaborators: access.collaborators,
              }
            : l,
        ),
      );

      pushToast(`Shared “${target.name}” with ${cleanedEmail}.`, 'success');
      trackEvent('list/shared-invite');
    },
    [applyListsUpdate, ensureDriveToken, pushToast],
  );

  const removeListCollaborator = useCallback(
    async (listId: string, permissionId: string, emailLabel?: string) => {
      const target = listsRef.current.find((l) => l.id === listId);
      if (!target || target.role !== 'owner' || !target.driveFileId) return;
      const { token } = await ensureDriveToken({ requireFileScope: true });
      await removeDriveFilePermission(token, target.driveFileId, permissionId);
      const access = await fetchDriveFileAccess(
        token,
        target.driveFileId,
        syncMetaRef.current.connectedEmail,
      );
      await applyListsUpdate((prev) =>
        prev.map((l) =>
          l.id === listId
            ? {
                ...l,
                collaborators: access.collaborators,
                sharedWith: access.collaborators
                  .filter((c) => c.role !== 'owner')
                  .map((c) => c.email),
              }
            : l,
        ),
      );
      pushToast(
        emailLabel ? `Removed ${emailLabel} from “${target.name}”.` : 'Collaborator removed.',
        'info',
      );
    },
    [applyListsUpdate, ensureDriveToken, pushToast],
  );

  const joinSharedList = useCallback(async () => {
    if (!isGoogleSyncConfigured()) {
      pushToast('Google Drive sync is not configured for this build.', 'warning');
      return;
    }
    if (!isGooglePickerConfigured()) {
      pushToast(
        'Joining shared lists requires VITE_GOOGLE_API_KEY (with Google Picker API enabled).',
        'warning',
        { durationMs: 7000 },
      );
      return;
    }

    try {
      const { token } = await ensureDriveToken({ requireFileScope: true });
      const picked = await openGoogleDrivePicker(token);
      if (!picked) return;

      // Already joined? Just switch to it
      const existing = listsRef.current.find((l) => l.driveFileId === picked.fileId);
      if (existing) {
        await selectList(existing.id);
        pushToast(`Switched to “${existing.name}”.`, 'info');
        return;
      }

      const access = await fetchDriveFileAccess(
        token,
        picked.fileId,
        syncMetaRef.current.connectedEmail,
      );

      const outcome = await syncWithGoogleDrive(
        token,
        [],
        { driveFileId: picked.fileId, driveEtag: null },
        {
          skipUploadIfUnchanged: true,
          readOnly: !access.canEdit,
          space: 'drive',
        },
      );

      const fallbackName = picked.name
        .replace(/^Taskigrafo\s*-\s*/i, '')
        .replace(/\.(taskigrafo|json)$/i, '')
        .trim();
      const newListId = generateId();
      const now = Date.now();
      const joinedList: TaskList = {
        id: newListId,
        name: outcome.remoteListName || fallbackName || 'Shared List',
        createdAt: now,
        updatedAt: now,
        role: access.myRole,
        syncMode: 'shared-drive',
        settings: { ...DEFAULT_LIST_SETTINGS, ...outcome.remoteListSettings },
        driveFileId: picked.fileId,
        driveEtag: outcome.metaPatch.driveEtag ?? null,
        lastSyncedAt: now,
        localRevision: 0,
        lastSyncedRevision: 0,
        hasUnreadUpdates: false,
        collaborators: access.collaborators,
        sharedWith: access.collaborators.filter((c) => c.role !== 'owner').map((c) => c.email),
      };

      // Update monotonic timestamp floor from remote tasks
      for (const t of outcome.tasks) {
        if (t.updatedAt > maxSeenTimestampRef.current) {
          maxSeenTimestampRef.current = t.updatedAt;
        }
      }

      const stampedTasks = outcome.tasks.map((t) => ({ ...t, listId: newListId }));
      await enqueueTaskWrite(async () => {
        const nextAll = [...tasksRef.current, ...stampedTasks];
        tasksRef.current = nextAll;
        setTasks(nextAll);
        await replaceAllTasks(nextAll);
      });

      await applyListsUpdate((prev) => [...prev, joinedList]);
      activeListIdRef.current = newListId;
      const nextSettings: AppSettings = { ...settings, activeListId: newListId };
      setSettings(nextSettings);
      await saveSettings(nextSettings);

      pushToast(
        access.canEdit
          ? `Joined shared list “${joinedList.name}”.`
          : `Joined “${joinedList.name}” (view-only).`,
        'success',
      );
      trackEvent('list/joined-shared');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Could not join shared list.',
        'error',
        { durationMs: 7000 },
      );
    }
  }, [applyListsUpdate, enqueueTaskWrite, ensureDriveToken, pushToast, selectList, settings]);

  const renameList = useCallback(
    async (listId: string, newName: string) => {
      const trimmed = newName.trim().slice(0, 60);
      if (!trimmed) return;
      const now = Date.now();
      await applyListsUpdate((prev) =>
        prev.map((l) =>
          l.id === listId
            ? { ...l, name: trimmed, updatedAt: now, localRevision: l.localRevision + 1 }
            : l,
        ),
      );
      await applySyncMetaUpdate((prev) => ({ ...prev, localRevision: prev.localRevision + 1 }));
    },
    [applyListsUpdate, applySyncMetaUpdate],
  );

  const updateListSettings = useCallback(
    async (listId: string, nextBehavior: ListBehaviorSettings) => {
      const target = listsRef.current.find((l) => l.id === listId);
      if (!target || target.role !== 'owner') {
        pushToast('Only the list owner can change list behavior settings.', 'warning');
        return;
      }
      const prevBehavior = { ...DEFAULT_LIST_SETTINGS, ...target.settings };
      const now = Date.now();
      await applyListsUpdate((prev) =>
        prev.map((l) =>
          l.id === listId
            ? {
                ...l,
                settings: { ...DEFAULT_LIST_SETTINGS, ...nextBehavior },
                updatedAt: now,
                localRevision: l.localRevision + 1,
              }
            : l,
        ),
      );
      await applySyncMetaUpdate((prev) => ({ ...prev, localRevision: prev.localRevision + 1 }));
      if (!prevBehavior.autoArchiveCompletedSubtasks && nextBehavior.autoArchiveCompletedSubtasks) {
        trackEvent('list/behavior/subtask-archive-on');
      }
      if (!prevBehavior.reuseArchivedTasks && nextBehavior.reuseArchivedTasks) {
        trackEvent('list/behavior/reuse-archived-on');
      }
    },
    [applyListsUpdate, applySyncMetaUpdate, pushToast],
  );

  const deleteList = useCallback(
    async (listId: string) => {
      if (listId === DEFAULT_LIST_ID) {
        pushToast('Your Personal list cannot be deleted.', 'warning');
        return;
      }
      const currentLists = listsRef.current;
      if (currentLists.length <= 1) {
        pushToast('Cannot delete your only remaining list.', 'warning');
        return;
      }
      const target = currentLists.find((l) => l.id === listId);
      if (!target) return;

      syncEpochRef.current += 1;

      // If owner and connected to Google Drive with a remote file, remove the remote file too
      if (target.role === 'owner' && target.driveFileId && accessToken && accessToken.expiresAt > Date.now()) {
        try {
          await deleteRemoteDbFile(accessToken.token, target.driveFileId);
        } catch (err) {
          console.error('Failed to delete remote list file:', err);
          pushToast(
            `Deleted “${target.name}” locally, but could not remove its Google Drive file.`,
            'warning',
          );
        }
      }

      const remainingLists = currentLists.filter((l) => l.id !== listId);
      await applyListsUpdate(() => remainingLists);

      // Remove all local tasks belonging to the deleted list
      await enqueueTaskWrite(async () => {
        const nextTasks = tasksRef.current.filter((t) => (t.listId ?? DEFAULT_LIST_ID) !== listId);
        tasksRef.current = nextTasks;
        setTasks(nextTasks);
        await replaceAllTasks(nextTasks);
      });

      if (activeListIdRef.current === listId) {
        const fallbackId = remainingLists[0].id;
        activeListIdRef.current = fallbackId;
        const nextSettings: AppSettings = { ...settings, activeListId: fallbackId };
        setSettings(nextSettings);
        await saveSettings(nextSettings);
      }

      pushToast(
        target.role === 'owner'
          ? `Deleted list “${target.name}”.`
          : `Left list “${target.name}”.`,
        'info',
      );
    },
    [accessToken, applyListsUpdate, enqueueTaskWrite, pushToast, settings],
  );

  // Core Google Drive sync runner (shared by manual sync, refresh login, and auto-sync)
  // Syncs the active list and gently checks inactive lists in the background for remote updates.
  const performDriveSync = useCallback(
    async (opts?: {
      silent?: boolean;
      allowAuthPrompt?: boolean;
      skipUploadIfUnchanged?: boolean;
      includeInactive?: boolean;
      overrideToken?: string;
      profilePatch?: Partial<SyncMeta>;
    }) => {
      const silent = opts?.silent ?? false;
      const allowAuthPrompt = opts?.allowAuthPrompt ?? true;
      const includeInactive = opts?.includeInactive ?? true;

      if (!isGoogleSyncConfigured()) {
        if (!silent) {
          pushToast('Google Drive sync is not configured for this build.', 'warning');
        }
        return;
      }

      if (syncInFlightRef.current) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const netMsg = 'No internet connection. Changes are saved locally.';
        void applySyncMetaUpdate((prev) => ({
          ...prev,
          lastError: netMsg,
          lastErrorKind: 'network',
        }));
        if (!silent) pushToast(netMsg, 'warning');
        return;
      }

      syncInFlightRef.current = true;
      setIsSyncing(true);
      void applySyncMetaUpdate((prev) =>
        prev.lastError || prev.lastErrorKind
          ? { ...prev, lastError: null, lastErrorKind: null }
          : prev,
      );

      try {
        const hasSharedLists = listsRef.current.some((l) => l.syncMode === 'shared-drive');
        const requestedScopes = hasSharedLists
          ? [DRIVE_APPDATA_SCOPE, DRIVE_FILE_SCOPE]
          : [DRIVE_APPDATA_SCOPE];

        let token = opts?.overrideToken ?? accessToken?.token;
        let tokenScopes = accessToken?.scopes;
        let profilePatch: Partial<SyncMeta> = opts?.profilePatch ?? {};
        const isExpired =
          !opts?.overrideToken && (!accessToken || accessToken.expiresAt <= Date.now());
        const missingFileScope =
          !opts?.overrideToken && hasSharedLists && !hasScope(tokenScopes, DRIVE_FILE_SCOPE);

        if (!token || isExpired || (missingFileScope && allowAuthPrompt)) {
          if (!allowAuthPrompt) {
            return;
          }
          const metaBeforeAuth = syncMetaRef.current;
          const res = await requestGoogleAccessToken(
            '',
            metaBeforeAuth.connectedEmail,
            requestedScopes,
          );
          profilePatch = await verifyAndBindDriveAccount(res.accessToken, metaBeforeAuth);
          token = res.accessToken;
          tokenScopes = res.scopes;
          const nextSession = {
            token: res.accessToken,
            expiresAt: res.expiresAt,
            scopes: res.scopes,
          };
          setAccessToken(nextSession);
          void saveDriveSession(nextSession);
          setNowMs(Date.now());
        } else if (!syncMetaRef.current.connectedEmail && !profilePatch.connectedEmail) {
          // Backfill account profile for sessions connected before this update
          profilePatch = await verifyAndBindDriveAccount(token, syncMetaRef.current);
        }

        const epochAtStart = syncEpochRef.current;
        const metaRevisionAtStart = syncMetaRef.current.localRevision;

        // Discover any segregated list-*.json files created on another device in appDataFolder
        if (includeInactive) {
          try {
            const remoteFiles = await listRemoteAppDataFiles(token);
            if (syncEpochRef.current !== epochAtStart) return;
            const knownIds = new Set(listsRef.current.map((l) => l.id));
            const knownFileIds = new Set(
              listsRef.current.map((l) => l.driveFileId).filter(Boolean) as string[],
            );
            const discovered: TaskList[] = [];
            for (const f of remoteFiles) {
              const match = /^list-(.+)\.json$/.exec(f.name);
              if (!match) continue;
              const remoteListId = match[1];
              if (knownIds.has(remoteListId) || knownFileIds.has(f.id)) continue;
              const now = Date.now();
              discovered.push({
                id: remoteListId,
                name: 'Synced List',
                createdAt: now,
                updatedAt: now,
                role: 'owner',
                syncMode: 'personal-drive',
                driveFileId: f.id,
                driveEtag: null,
                lastSyncedAt: null,
                localRevision: 0,
                lastSyncedRevision: 0,
                hasUnreadUpdates: false,
              });
            }
            if (discovered.length > 0) {
              await applyListsUpdate((prev) => [...prev, ...discovered]);
            }
          } catch {
            // Non-fatal: active list sync still proceeds
          }
        }

        const currentActiveId = activeListIdRef.current;
        const listsSnapshot = [...listsRef.current];
        const orderedLists = [
          ...listsSnapshot.filter((l) => l.id === currentActiveId),
          ...(includeInactive ? listsSnapshot.filter((l) => l.id !== currentActiveId) : []),
        ];

        let totalCyclesBroken = 0;
        let totalOrphansPromoted = 0;
        let totalConflictsResolved = 0;
        let primaryDirection: 'created' | 'merged' | 'pushed' | 'unchanged' = 'unchanged';

        for (const list of orderedLists) {
          if (syncEpochRef.current !== epochAtStart) return;
          const isActive = list.id === activeListIdRef.current;
          const isSharedDrive = list.syncMode === 'shared-drive';

          // Skip shared-drive lists if the current token does not yet include drive.file
          if (isSharedDrive && !hasScope(tokenScopes, DRIVE_FILE_SCOPE)) {
            continue;
          }

          const listRevisionAtStart = list.localRevision;
          const hasPendingForList = list.localRevision > list.lastSyncedRevision;
          const localTasksForList = tasksRef.current.filter(
            (t) => (t.listId ?? DEFAULT_LIST_ID) === list.id,
          );

          // Skip creating remote files for empty inactive lists until they have content or are active
          if (!list.driveFileId && !isActive && localTasksForList.length === 0 && !hasPendingForList) {
            continue;
          }

          // For shared Drive lists, refresh live permissions & read-only capability
          let liveRole = list.role;
          let liveCollaborators = list.collaborators;
          if (isSharedDrive && list.driveFileId) {
            try {
              const access = await fetchDriveFileAccess(
                token,
                list.driveFileId,
                syncMetaRef.current.connectedEmail,
              );
              liveRole = access.myRole;
              liveCollaborators = access.collaborators;
            } catch (err) {
              if (err instanceof DriveAccessRevokedError) {
                // GDPR clean revocation: remove inaccessible shared list & its local copy
                const remaining = listsRef.current.filter((l) => l.id !== list.id);
                if (remaining.length > 0) {
                  await applyListsUpdate(() => remaining);
                  await enqueueTaskWrite(async () => {
                    const pruned = tasksRef.current.filter(
                      (t) => (t.listId ?? DEFAULT_LIST_ID) !== list.id,
                    );
                    tasksRef.current = pruned;
                    setTasks(pruned);
                    await replaceAllTasks(pruned);
                  });
                  if (activeListIdRef.current === list.id) {
                    activeListIdRef.current = remaining[0].id;
                    const nextSettings = { ...settings, activeListId: remaining[0].id };
                    setSettings(nextSettings);
                    await saveSettings(nextSettings);
                  }
                  pushToast(
                    `Removed “${list.name}” — you no longer have access to this shared Google Drive file.`,
                    'warning',
                    { durationMs: 7000 },
                  );
                }
                continue;
              }
              throw err;
            }
          }

          const outcome = await syncWithGoogleDrive(
            token,
            localTasksForList,
            { driveFileId: list.driveFileId, driveEtag: list.driveEtag },
            {
              skipUploadIfUnchanged: isActive
                ? Boolean(opts?.skipUploadIfUnchanged && !hasPendingForList)
                : !hasPendingForList,
              filename: isSharedDrive
                ? buildSharedDriveFilename(list.name)
                : getDriveFilenameForList(list.id),
              listId: list.id,
              listName: list.name,
              listSettings: { ...DEFAULT_LIST_SETTINGS, ...list.settings },
              isOwner: liveRole === 'owner',
              readOnly: liveRole === 'reader',
              space: isSharedDrive ? 'drive' : 'appDataFolder',
            },
          );

          if (syncEpochRef.current !== epochAtStart) return;
          if (isActive) {
            primaryDirection = outcome.direction;
          }

          // Advance monotonic timestamp floor from remote tasks to resist collaborator clock skew
          for (const t of outcome.tasks) {
            if (t.updatedAt > maxSeenTimestampRef.current) {
              maxSeenTimestampRef.current = t.updatedAt;
            }
          }

          let extraCyclesBroken = 0;
          let extraOrphansPromoted = 0;
          let extraConflictsResolved = 0;

          if (outcome.direction !== 'unchanged') {
            await enqueueTaskWrite(async () => {
              if (syncEpochRef.current !== epochAtStart) return;
              const latestLocalForList = tasksRef.current.filter(
                (t) => (t.listId ?? DEFAULT_LIST_ID) === list.id,
              );
              const stampedOutcome = outcome.tasks.map((t) => ({ ...t, listId: list.id }));
              const reconciled =
                liveRole === 'reader'
                  ? {
                      merged: stampedOutcome,
                      cyclesBroken: 0,
                      orphansPromoted: 0,
                      conflictsResolved: 0,
                    }
                  : reconcileInFlightSync(latestLocalForList, stampedOutcome);
              extraCyclesBroken = reconciled.cyclesBroken;
              extraOrphansPromoted = reconciled.orphansPromoted;
              extraConflictsResolved = reconciled.conflictsResolved;

              const otherListTasks = tasksRef.current.filter(
                (t) => (t.listId ?? DEFAULT_LIST_ID) !== list.id,
              );
              const mergedAll = [...otherListTasks, ...reconciled.merged];
              tasksRef.current = mergedAll;
              setTasks(mergedAll);
              await replaceAllTasks(mergedAll);
            });
          }

          if (syncEpochRef.current !== epochAtStart) return;

          const markUnread = list.id !== activeListIdRef.current && outcome.remoteChanged;
          await applyListsUpdate((prev) =>
            prev.map((l) => {
              if (l.id !== list.id) return l;
              return {
                ...l,
                name: outcome.remoteListName && !hasPendingForList ? outcome.remoteListName : l.name,
                settings:
                  outcome.remoteListSettings && (liveRole !== 'owner' || !hasPendingForList)
                    ? { ...DEFAULT_LIST_SETTINGS, ...outcome.remoteListSettings }
                    : l.settings,
                role: liveRole,
                collaborators: liveCollaborators,
                sharedWith: liveCollaborators
                  ? liveCollaborators.filter((c) => c.role !== 'owner').map((c) => c.email)
                  : l.sharedWith,
                driveFileId: outcome.metaPatch.driveFileId ?? l.driveFileId,
                driveEtag:
                  outcome.metaPatch.driveEtag !== undefined
                    ? outcome.metaPatch.driveEtag
                    : l.driveEtag,
                lastSyncedAt: outcome.metaPatch.lastSyncedAt ?? Date.now(),
                lastSyncedRevision: Math.max(l.lastSyncedRevision, listRevisionAtStart),
                hasUnreadUpdates:
                  l.id === activeListIdRef.current
                    ? false
                    : l.hasUnreadUpdates || markUnread,
              };
            }),
          );

          totalCyclesBroken += outcome.cyclesBroken + extraCyclesBroken;
          totalOrphansPromoted += outcome.orphansPromoted + extraOrphansPromoted;
          totalConflictsResolved += outcome.conflictsResolved + extraConflictsResolved;
        }

        if (syncEpochRef.current !== epochAtStart) return;

        const defaultList = listsRef.current.find((l) => l.id === DEFAULT_LIST_ID);
        await applySyncMetaUpdate((prev) => ({
          ...prev,
          ...profilePatch,
          driveFileId: defaultList?.driveFileId ?? prev.driveFileId,
          driveEtag: defaultList?.driveEtag ?? prev.driveEtag,
          lastSyncedAt: Date.now(),
          lastError: null,
          lastErrorKind: null,
          lastSyncedRevision: Math.max(prev.lastSyncedRevision, metaRevisionAtStart),
        }));

        const notices: string[] = [];
        if (totalCyclesBroken > 0) {
          notices.push(
            `Broke ${totalCyclesBroken} cycle${totalCyclesBroken === 1 ? '' : 's'}`,
          );
        }
        if (totalOrphansPromoted > 0) {
          notices.push(
            `Promoted ${totalOrphansPromoted} orphaned task${totalOrphansPromoted === 1 ? '' : 's'}`,
          );
        }

        if (notices.length > 0) {
          pushToast(`Synced (${notices.join(', ')}).`, 'warning');
        } else if (!silent) {
          pushToast(
            primaryDirection === 'created'
              ? 'Created backup in Google Drive app folder.'
              : 'Synced with Google Drive.',
            'success',
          );
        }
      } catch (err) {
        const networkErr = isNetworkError(err);
        const message = networkErr
          ? 'Sync paused due to network connectivity.'
          : err instanceof Error
            ? err.message
            : 'Google Drive sync failed.';
        await applySyncMetaUpdate((prev) => ({
          ...prev,
          lastError: message,
          lastErrorKind: networkErr ? 'network' : 'other',
        }));
        if (!networkErr || !silent) {
          pushToast(message, networkErr ? 'warning' : 'error');
        }
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [
      accessToken,
      applyListsUpdate,
      applySyncMetaUpdate,
      enqueueTaskWrite,
      pushToast,
      verifyAndBindDriveAccount,
    ],
  );

  const runDriveSync = useCallback(async () => {
    trackEvent('sync/manual');
    await performDriveSync({ silent: false, allowAuthPrompt: true, skipUploadIfUnchanged: false });
  }, [performDriveSync]);

  const refreshDriveSession = useCallback(async () => {
    if (!isGoogleSyncConfigured()) {
      pushToast('Google Drive sync is not configured for this build.', 'warning');
      return;
    }
    try {
      const hasSharedLists = listsRef.current.some((l) => l.syncMode === 'shared-drive');
      const scopes = hasSharedLists
        ? [DRIVE_APPDATA_SCOPE, DRIVE_FILE_SCOPE]
        : [DRIVE_APPDATA_SCOPE];
      const res = await requestGoogleAccessToken('', syncMetaRef.current.connectedEmail, scopes);
      const profilePatch = await verifyAndBindDriveAccount(res.accessToken, syncMetaRef.current);
      const nextSession = {
        token: res.accessToken,
        expiresAt: res.expiresAt,
        scopes: res.scopes,
      };
      setAccessToken(nextSession);
      await saveDriveSession(nextSession);
      setNowMs(Date.now());
      trackEvent('sync/connected');
      await performDriveSync({
        silent: false,
        allowAuthPrompt: false,
        skipUploadIfUnchanged: false,
        overrideToken: res.accessToken,
        profilePatch,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not refresh Google session.', 'error', {
        durationMs: 7000,
      });
    }
  }, [performDriveSync, pushToast, syncMeta, verifyAndBindDriveAccount]);

  const signInDrive = useCallback(async () => {
    if (!isGoogleSyncConfigured()) {
      pushToast('Google Drive sync is not configured for this build.', 'warning');
      return;
    }
    try {
      const hasSharedLists = listsRef.current.some((l) => l.syncMode === 'shared-drive');
      const scopes = hasSharedLists
        ? [DRIVE_APPDATA_SCOPE, DRIVE_FILE_SCOPE]
        : [DRIVE_APPDATA_SCOPE];
      const res = await requestGoogleAccessToken(
        'consent',
        syncMetaRef.current.connectedEmail,
        scopes,
      );
      const profilePatch = await verifyAndBindDriveAccount(res.accessToken, syncMetaRef.current);
      const nextSession = {
        token: res.accessToken,
        expiresAt: res.expiresAt,
        scopes: res.scopes,
      };
      setAccessToken(nextSession);
      await saveDriveSession(nextSession);
      setNowMs(Date.now());
      trackEvent('sync/connected');
      await performDriveSync({
        silent: false,
        allowAuthPrompt: false,
        skipUploadIfUnchanged: false,
        overrideToken: res.accessToken,
        profilePatch,
      });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Google sign-in failed.', 'error', {
        durationMs: 7000,
      });
    }
  }, [performDriveSync, pushToast, syncMeta, verifyAndBindDriveAccount]);

  const signOutDrive = useCallback(async () => {
    syncEpochRef.current += 1;
    if (accessToken) {
      revokeGoogleAccessToken(accessToken.token);
      setAccessToken(null);
    }
    await saveDriveSession(null);
    await applyListsUpdate((prev) =>
      prev.map((l) => ({
        ...l,
        driveFileId: null,
        driveEtag: null,
        hasUnreadUpdates: false,
      })),
    );
    await applySyncMetaUpdate(() => ({ ...DEFAULT_SYNC_META }));
    trackEvent('sync/disconnected');
    pushToast('Disconnected Google Drive. Local tasks remain intact.', 'info');
  }, [accessToken, applyListsUpdate, applySyncMetaUpdate, pushToast]);

  const setAutoSyncDeferred = useCallback((deferred: boolean) => {
    autoSyncDeferredRef.current = deferred;
    setAutoSyncDeferredState(deferred);
  }, []);

  // Auto-sync 1: Debounced push (~4s) after local edits while session is active
  // Deferred while any dialog is open so background sync never disrupts typing or focus.
  useEffect(() => {
    if (
      !loaded ||
      !settings.autoSyncEnabled ||
      !isDriveConnected ||
      !hasUnsyncedChanges ||
      isSyncing ||
      autoSyncDeferred
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (
        autoSyncDeferredRef.current ||
        (typeof document !== 'undefined' &&
          Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]')))
      ) {
        deferredPollPendingRef.current = true;
        return;
      }
      void performDriveSync({
        silent: true,
        allowAuthPrompt: false,
        skipUploadIfUnchanged: false,
      });
    }, 4_000);
    return () => window.clearTimeout(timer);
  }, [
    loaded,
    settings.autoSyncEnabled,
    isDriveConnected,
    hasUnsyncedChanges,
    isSyncing,
    autoSyncDeferred,
    syncMeta.localRevision,
    performDriveSync,
  ]);

  // Auto-sync 2: Configurable periodic poll (default 10s) while tab is visible + focus/online/offline hooks
  // Deferred while any dialog is open, then flushed immediately once all dialogs close.
  useEffect(() => {
    if (!loaded || !settings.autoSyncEnabled || !isDriveConnected) return;

    const triggerBackgroundSync = () => {
      if (document.visibilityState !== 'visible') return;
      if (
        autoSyncDeferredRef.current ||
        Boolean(document.querySelector('[role="dialog"], [role="alertdialog"]'))
      ) {
        deferredPollPendingRef.current = true;
        return;
      }
      deferredPollPendingRef.current = false;
      const meta = syncMetaRef.current;
      const pendingLocal = meta.localRevision > meta.lastSyncedRevision;
      void performDriveSync({
        silent: true,
        allowAuthPrompt: false,
        skipUploadIfUnchanged: !pendingLocal,
      });
    };

    // If a poll was skipped while a dialog was open, flush it now that dialogs are closed
    if (!autoSyncDeferred && deferredPollPendingRef.current) {
      triggerBackgroundSync();
    }

    const intervalMs = Math.max(5, settings.syncIntervalSeconds || 10) * 1000;
    const interval = window.setInterval(triggerBackgroundSync, intervalMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') triggerBackgroundSync();
    };
    const onOnline = () => triggerBackgroundSync();
    const onOffline = () => {
      void applySyncMetaUpdate((prev) => ({
        ...prev,
        lastError: 'No internet connection. Changes are saved locally.',
        lastErrorKind: 'network',
      }));
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [
    loaded,
    settings.autoSyncEnabled,
    settings.syncIntervalSeconds,
    isDriveConnected,
    autoSyncDeferred,
    applySyncMetaUpdate,
    performDriveSync,
  ]);

  const deleteDriveBackup = useCallback(async () => {
    if (!isGoogleSyncConfigured()) return;
    const remoteFileIds = Array.from(
      new Set(
        [
          syncMetaRef.current.driveFileId,
          ...listsRef.current.filter((l) => l.role === 'owner').map((l) => l.driveFileId),
        ].filter(Boolean) as string[],
      ),
    );
    if (remoteFileIds.length === 0) {
      pushToast('No linked Google Drive backup found.', 'info');
      return;
    }
    if (syncInFlightRef.current) {
      pushToast('Sync is in progress. Please try again in a moment.', 'warning');
      return;
    }
    syncInFlightRef.current = true;
    setIsSyncing(true);
    try {
      let token = accessToken?.token;
      if (!token || !accessToken || accessToken.expiresAt <= Date.now()) {
        const res = await requestGoogleAccessToken('', syncMetaRef.current.connectedEmail);
        await verifyAndBindDriveAccount(res.accessToken, syncMetaRef.current);
        token = res.accessToken;
      }
      for (const fileId of remoteFileIds) {
        await deleteRemoteDbFile(token, fileId);
      }
      // Disconnect & revoke token so auto-sync does not immediately re-create files
      syncEpochRef.current += 1;
      revokeGoogleAccessToken(token);
      setAccessToken(null);
      await saveDriveSession(null);
      await applyListsUpdate((prev) =>
        prev.map((l) => ({
          ...l,
          driveFileId: null,
          driveEtag: null,
          hasUnreadUpdates: false,
        })),
      );
      await applySyncMetaUpdate(() => ({ ...DEFAULT_SYNC_META }));
      pushToast('Deleted Google Drive backup and disconnected Drive.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to delete Drive backup.', 'error');
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [accessToken, applyListsUpdate, applySyncMetaUpdate, pushToast, verifyAndBindDriveAccount]);

  // Local JSON Backup & Restore (scoped to active list)
  const exportSnapshotJson = useCallback((): string => {
    const currentListId = activeListIdRef.current;
    const currentList = listsRef.current.find((l) => l.id === currentListId);
    const snapshot: DbSnapshot = {
      version: 1,
      listId: currentListId,
      listName: currentList?.name,
      listSettings: { ...DEFAULT_LIST_SETTINGS, ...currentList?.settings },
      exportedAt: Date.now(),
      tasks: tasksRef.current.filter(
        (t) => (t.listId ?? DEFAULT_LIST_ID) === currentListId && t.deletedAt === null,
      ),
    };
    trackEvent('backup/exported');
    return JSON.stringify(snapshot, null, 2);
  }, []);

  const importSnapshotJson = useCallback(
    async (rawJson: string) => {
      const { snapshot, cyclesBroken, orphansPromoted } = parseAndValidateSnapshotJson(rawJson);
      const targetListId = activeListIdRef.current;
      const stamped = snapshot.tasks.map((t) => ({ ...t, listId: targetListId }));
      syncEpochRef.current += 1;
      clearHistory();
      const nextAll = [
        ...tasksRef.current.filter((t) => (t.listId ?? DEFAULT_LIST_ID) !== targetListId),
        ...stamped,
      ];
      applyTasksUpdate(() => nextAll);
      await enqueueTaskWrite(() => replaceAllTasks(nextAll));
      await bumpLocalRevision(targetListId);
      trackEvent('backup/imported');

      const liveCount = stamped.filter((t) => !t.deletedAt).length;
      const notices: string[] = [];
      if (cyclesBroken > 0) {
        notices.push(`broke ${cyclesBroken} cycle${cyclesBroken === 1 ? '' : 's'}`);
      }
      if (orphansPromoted > 0) {
        notices.push(`promoted ${orphansPromoted} orphan${orphansPromoted === 1 ? '' : 's'}`);
      }
      pushToast(
        notices.length > 0
          ? `Imported ${liveCount} tasks (${notices.join(', ')}).`
          : `Imported ${liveCount} tasks.`,
        notices.length > 0 ? 'warning' : 'success',
      );
    },
    [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, pushToast],
  );

  const loadSampleData = useCallback(async () => {
    const targetListId = activeListIdRef.current;
    const sample = createSampleTasks().map((t) => ({ ...t, listId: targetListId }));
    syncEpochRef.current += 1;
    clearHistory();
    const otherTasks = tasksRef.current.filter((t) => (t.listId ?? DEFAULT_LIST_ID) !== targetListId);
    const currentTasks = tasksRef.current.filter(
      (t) => (t.listId ?? DEFAULT_LIST_ID) === targetListId,
    );
    const targetList = listsRef.current.find((l) => l.id === targetListId);
    let nextForList: Task[];
    if (targetList?.driveFileId || syncMetaRef.current.driveFileId) {
      const now = Date.now();
      const tombstones = currentTasks.map((t) =>
        t.deletedAt === null ? toScrubbedTombstone(t, now) : t,
      );
      nextForList = [...tombstones, ...sample];
    } else {
      nextForList = sample;
    }
    const nextAll = [...otherTasks, ...nextForList];
    applyTasksUpdate(() => nextAll);
    await enqueueTaskWrite(() => replaceAllTasks(nextAll));
    setCollapsedIds(new Set());
    await bumpLocalRevision(targetListId);
    pushToast('Loaded sample task tree.', 'info');
  }, [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, pushToast]);

  const wipeAllTasks = useCallback(async () => {
    const targetListId = activeListIdRef.current;
    syncEpochRef.current += 1;
    clearHistory();
    const otherTasks = tasksRef.current.filter((t) => (t.listId ?? DEFAULT_LIST_ID) !== targetListId);
    const currentTasks = tasksRef.current.filter(
      (t) => (t.listId ?? DEFAULT_LIST_ID) === targetListId,
    );
    const targetList = listsRef.current.find((l) => l.id === targetListId);
    if (targetList?.driveFileId || syncMetaRef.current.driveFileId) {
      const now = Date.now();
      const tombstones = currentTasks.map((t) =>
        t.deletedAt === null ? toScrubbedTombstone(t, now) : t,
      );
      const nextAll = [...otherTasks, ...tombstones];
      applyTasksUpdate(() => nextAll);
      await enqueueTaskWrite(() => replaceAllTasks(nextAll));
      setCollapsedIds(new Set());
      await bumpLocalRevision(targetListId);
      pushToast('Cleared all tasks in this list (sync to propagate deletion to Google Drive).', 'info');
    } else if (otherTasks.length === 0) {
      applyTasksUpdate(() => []);
      await enqueueTaskWrite(() => clearAllTasks());
      setCollapsedIds(new Set());
      await bumpLocalRevision(targetListId);
      pushToast('Cleared all local tasks.', 'info');
    } else {
      applyTasksUpdate(() => otherTasks);
      await enqueueTaskWrite(() => replaceAllTasks(otherTasks));
      setCollapsedIds(new Set());
      await bumpLocalRevision(targetListId);
      pushToast('Cleared all tasks in this list.', 'info');
    }
  }, [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, pushToast]);

  return {
    loaded,
    tasks: activeListTasks,
    allTasks: tasks,
    lists,
    activeListId,
    activeList,
    activeListSettings,
    isActiveListReadOnly,
    listTaskCounts,
    hasAnyUnreadListUpdates,
    activeTasks,
    archivedTasks,
    liveMap,
    childrenMap,
    activeChildrenMap,
    archivedChildrenMap,
    visualStates,
    metrics,
    settings,
    syncMeta,
    syncStatus,
    tokenMinutesLeft,
    hasUnsyncedChanges,
    isSyncing,
    isDriveConnected,
    isDriveConfigured: isGoogleSyncConfigured(),
    isPickerConfigured: isGooglePickerConfigured(),
    collapsedIds,
    searchQuery,
    setSearchQuery,
    toasts,
    dismissToast,
    clearAllToasts,
    setToastsPaused,
    selectList,
    createList,
    renameList,
    updateListSettings,
    deleteList,
    shareListWithEmail,
    removeListCollaborator,
    joinSharedList,
    createTask,
    updateTask,
    toggleTaskCompleted,
    archiveTask,
    unarchiveTask,
    reuseArchivedTask,
    reparentTask,
    reorderTask,
    deleteTaskWithStrategy,
    canUndo,
    canRedo,
    undo,
    redo,
    toggleCollapse,
    expandAll,
    collapseAllParents,
    setViewMode,
    setTheme,
    toggleTheme,
    setFabPosition,
    toggleHideToasts,
    toggleShakeToReportBug,
    toggleAutoArchiveCompletedRoots,
    toggleAutoArchiveCompletedSubtasks,
    toggleReuseArchivedTasks,
    toggleAutoSync,
    setSyncIntervalSeconds,
    toggleAnalytics,
    runDriveSync,
    setAutoSyncDeferred,
    refreshDriveSession,
    signInDrive,
    signOutDrive,
    deleteDriveBackup,
    exportSnapshotJson,
    importSnapshotJson,
    loadSampleData,
    wipeAllTasks,
  };
}
