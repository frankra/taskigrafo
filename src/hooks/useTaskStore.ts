import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clearAllTasks,
  DEFAULT_SETTINGS,
  DEFAULT_SYNC_META,
  getAllTasks,
  getDriveSession,
  getSettings,
  getSyncMeta,
  putTask,
  putTasks,
  replaceAllTasks,
  saveDriveSession,
  saveSettings,
  saveSyncMeta,
} from '../lib/db';
import {
  deleteRemoteDbFile,
  fetchDriveUserProfile,
  isGoogleSyncConfigured,
  requestGoogleAccessToken,
  revokeGoogleAccessToken,
  syncWithGoogleDrive,
} from '../lib/driveSync';
import { createSampleTasks } from '../lib/seed';
import { trackEvent } from '../lib/telemetry';
import { parseAndValidateSnapshotJson } from '../lib/validation';
import {
  buildChildrenMap,
  buildLiveTaskMap,
  computeAllVisualStates,
  computeGraphMetrics,
  generateId,
  getBreadcrumbPath,
  getDescendantIds,
  getSubtreeStats,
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
    completedAt: null,
    archivedAt: null,
    deletedAt: now,
    updatedAt: now,
  };
}
import type {
  AppSettings,
  DbSnapshot,
  DeleteSubtreeStrategy,
  FabPosition,
  Priority,
  SyncMeta,
  SyncStatusKind,
  Task,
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
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [syncMeta, setSyncMeta] = useState<SyncMeta>(DEFAULT_SYNC_META);
  const syncMetaRef = useRef<SyncMeta>(DEFAULT_SYNC_META);
  const [isSyncing, setIsSyncing] = useState(false);
  const [accessToken, setAccessToken] = useState<{ token: string; expiresAt: number } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const syncInFlightRef = useRef(false);
  /** Bumped on destructive full-state replacements or Drive disconnect to abort stale sync commits */
  const syncEpochRef = useRef(0);
  /** Serializes all IndexedDB task writes so replaceAllTasks never races with concurrent putTask calls */
  const taskWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastCounter = useRef(0);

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

  const applySyncMetaUpdate = useCallback(
    (updater: (prev: SyncMeta) => SyncMeta): Promise<SyncMeta> => {
      const next = updater(syncMetaRef.current);
      syncMetaRef.current = next;
      setSyncMeta(next);
      return saveSyncMeta(next).then(() => next);
    },
    [],
  );

  const pushToast = useCallback(
    (
      message: string,
      tone: ToastMessage['tone'] = 'info',
      options?: { action?: ToastMessage['action']; durationMs?: number },
    ) => {
      const id = ++toastCounter.current;
      const durationMs = options?.durationMs ?? 3600;
      setToasts((prev) => [
        ...prev.slice(-2),
        { id, message, tone, action: options?.action },
      ]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
      return id;
    },
    [],
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load persisted IndexedDB data on startup
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [loadedTasks, loadedSettings, loadedMeta, loadedSession] = await Promise.all([
          getAllTasks(),
          getSettings(),
          getSyncMeta(),
          getDriveSession(),
        ]);

        if (!active) return;

        if (loadedTasks.length === 0 && !loadedSettings.seeded) {
          const sample = createSampleTasks();
          const nextSettings: AppSettings = { ...loadedSettings, seeded: true };
          await Promise.all([putTasks(sample), saveSettings(nextSettings)]);
          if (!active) return;
          tasksRef.current = sample;
          setTasks(sample);
          setSettings(nextSettings);
        } else {
          const pruned = pruneOldTombstones(loadedTasks);
          if (pruned.length !== loadedTasks.length) {
            await replaceAllTasks(pruned);
          }
          if (!active) return;
          tasksRef.current = pruned;
          setTasks(pruned);
          setSettings(loadedSettings);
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

  // Derived maps & metrics
  const liveMap = useMemo(() => buildLiveTaskMap(tasks), [tasks]);
  const { activeTasks, archivedTasks } = useMemo(() => partitionTasksByArchive(tasks), [tasks]);
  const childrenMap = useMemo(() => buildChildrenMap(tasks), [tasks]);
  const activeChildrenMap = useMemo(() => buildChildrenMap(activeTasks), [activeTasks]);
  const archivedChildrenMap = useMemo(() => buildChildrenMap(archivedTasks), [archivedTasks]);
  const visualStates = useMemo(() => computeAllVisualStates(tasks), [tasks]);
  const metrics = useMemo(() => computeGraphMetrics(tasks), [tasks]);

  const bumpLocalRevision = useCallback(async () => {
    await applySyncMetaUpdate((prev) => ({ ...prev, localRevision: prev.localRevision + 1 }));
  }, [applySyncMetaUpdate]);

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
  const hasUnsyncedChanges = syncMeta.localRevision > syncMeta.lastSyncedRevision;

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

  // Task CRUD
  const createTask = useCallback(
    async (input: TaskInput): Promise<Task> => {
      const now = Date.now();
      const newTask: Task = {
        id: generateId(),
        parentId: input.parentId,
        title: input.title.trim().slice(0, MAX_TITLE_LENGTH),
        notes: input.notes?.trim().slice(0, MAX_NOTES_LENGTH) || undefined,
        completed: false,
        priority: input.priority,
        dueDate: input.dueDate || null,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
        archivedAt: null,
        deletedAt: null,
      };

      applyTasksUpdate((prev) => [...prev, newTask]);
      await enqueueTaskWrite(() => putTask(newTask));
      await bumpLocalRevision();

      // Auto-expand parent so the newly created subtask is immediately visible
      if (newTask.parentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(newTask.parentId!)) return prev;
          const next = new Set(prev);
          next.delete(newTask.parentId!);
          return next;
        });
      }

      // Compute depth for telemetry placeholder
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      let depth = 0;
      let cursor = newTask.parentId;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor);
        depth += 1;
        cursor = currentLiveMap.get(cursor)?.parentId ?? null;
      }

      trackEvent({
        name: 'task_created',
        props: {
          depth,
          has_due_date: Boolean(newTask.dueDate),
          priority: newTask.priority,
          created_from_view: settings.viewMode,
        },
      });

      return newTask;
    },
    [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, settings.viewMode],
  );

  const updateTask = useCallback(
    async (taskId: string, patch: Partial<Omit<Task, 'id' | 'createdAt'>>) => {
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      const existing = currentLiveMap.get(taskId);
      if (!existing) return;

      if (
        patch.parentId !== undefined &&
        wouldCreateCycle(taskId, patch.parentId, currentLiveMap)
      ) {
        pushToast('Cannot move a task inside its own subtask.', 'warning');
        return;
      }

      const nextParentId = patch.parentId !== undefined ? patch.parentId : existing.parentId;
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
        // Only root tasks may carry archivedAt
        archivedAt:
          nextParentId !== null
            ? null
            : patch.archivedAt !== undefined
              ? patch.archivedAt
              : (existing.archivedAt ?? null),
        updatedAt: Date.now(),
      };

      applyTasksUpdate((prev) => prev.map((t) => (t.id === taskId ? updated : t)));
      await enqueueTaskWrite(() => putTask(updated));
      await bumpLocalRevision();
    },
    [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, pushToast],
  );

  const toggleTaskCompleted = useCallback(
    async (taskId: string) => {
      const existing = liveMap.get(taskId);
      if (!existing) return;
      const nextCompleted = !existing.completed;
      const now = Date.now();
      const stats = getSubtreeStats(taskId, childrenMap);
      const wasOverdue = visualStates.get(taskId) === 'overdue';
      const shouldAutoArchive =
        nextCompleted && existing.parentId === null && settings.autoArchiveCompletedRoots;

      await updateTask(taskId, {
        completed: nextCompleted,
        completedAt: nextCompleted ? now : null,
        archivedAt: shouldAutoArchive ? now : null,
      });

      if (shouldAutoArchive) {
        const shortTitle =
          existing.title.length > 36 ? `${existing.title.slice(0, 36)}…` : existing.title;
        let toastId: number | null = null;
        toastId = pushToast(`Archived “${shortTitle}”.`, 'info', {
          durationMs: 8000,
          action: {
            label: 'Undo',
            onClick: () => {
              if (toastId !== null) dismissToast(toastId);
              void updateTask(taskId, {
                completed: false,
                completedAt: null,
                archivedAt: null,
              });
              pushToast('Task restored.', 'success');
            },
          },
        });
      }

      if (nextCompleted) {
        trackEvent({
          name: 'task_completed',
          props: {
            depth: getBreadcrumbPath(taskId, liveMap).length - 1,
            incomplete_subtask_count: stats.totalCount - stats.completedCount,
            was_overdue: wasOverdue,
          },
        });
      }
    },
    [
      childrenMap,
      dismissToast,
      liveMap,
      pushToast,
      settings.autoArchiveCompletedRoots,
      updateTask,
      visualStates,
    ],
  );

  const archiveTask = useCallback(
    async (taskId: string) => {
      const existing = liveMap.get(taskId);
      if (!existing || existing.parentId !== null || existing.archivedAt != null) return;
      const now = Date.now();
      await updateTask(taskId, { archivedAt: now });

      const shortTitle =
        existing.title.length > 36 ? `${existing.title.slice(0, 36)}…` : existing.title;
      let toastId: number | null = null;
      toastId = pushToast(`Archived “${shortTitle}”.`, 'info', {
        durationMs: 8000,
        action: {
          label: 'Undo',
          onClick: () => {
            if (toastId !== null) dismissToast(toastId);
            void updateTask(taskId, { archivedAt: null });
            pushToast('Task restored.', 'success');
          },
        },
      });
    },
    [dismissToast, liveMap, pushToast, updateTask],
  );

  const unarchiveTask = useCallback(
    async (taskId: string) => {
      const existing = liveMap.get(taskId);
      if (!existing) return;
      await updateTask(taskId, {
        archivedAt: null,
        completed: false,
        completedAt: null,
      });
      const shortTitle =
        existing.title.length > 36 ? `${existing.title.slice(0, 36)}…` : existing.title;
      pushToast(`Restored “${shortTitle}”.`, 'success');
    },
    [liveMap, pushToast, updateTask],
  );

  const reparentTask = useCallback(
    async (taskId: string, newParentId: string | null) => {
      const existing = liveMap.get(taskId);
      if (!existing || existing.parentId === newParentId) return;
      if (wouldCreateCycle(taskId, newParentId, liveMap)) {
        pushToast('Cannot move a task inside its own subtask.', 'warning');
        return;
      }
      await updateTask(taskId, { parentId: newParentId });
      if (newParentId) {
        setCollapsedIds((prev) => {
          if (!prev.has(newParentId)) return prev;
          const next = new Set(prev);
          next.delete(newParentId);
          return next;
        });
      }
      pushToast(newParentId ? 'Task moved under new parent.' : 'Task promoted to root.', 'info');
    },
    [liveMap, pushToast, updateTask],
  );

  const deleteTaskWithStrategy = useCallback(
    async (taskId: string, strategy: DeleteSubtreeStrategy['mode']) => {
      const currentLiveMap = buildLiveTaskMap(tasksRef.current);
      const currentChildrenMap = buildChildrenMap(tasksRef.current);
      const target = currentLiveMap.get(taskId);
      if (!target) return;

      const now = Date.now();
      const updatedRecords: Task[] = [];
      const previousRecords: Task[] = [];

      // Soft-delete target with scrubbed tombstone (preserves sync safety without retaining PII)
      previousRecords.push({ ...target });
      updatedRecords.push(toScrubbedTombstone(target, now));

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
      applyTasksUpdate((prev) => prev.map((t) => byId.get(t.id) ?? t));
      await enqueueTaskWrite(() => putTasks(updatedRecords));
      await bumpLocalRevision();

      let toastId: number | null = null;
      const undoAction: ToastMessage['action'] = {
        label: 'Undo',
        onClick: () => {
          if (toastId !== null) dismissToast(toastId);
          const restoreTime = Date.now();
          const restored = previousRecords.map((rec) => ({
            ...rec,
            deletedAt: null,
            // Bump updatedAt so restoration wins LWW sync merges cleanly
            updatedAt: restoreTime,
          }));
          const restoredById = new Map(restored.map((r) => [r.id, r]));
          applyTasksUpdate((prev) => {
            const existingIds = new Set(prev.map((t) => t.id));
            const updated = prev.map((t) => restoredById.get(t.id) ?? t);
            // If any restored record was somehow pruned in the meantime, re-insert it
            for (const rec of restored) {
              if (!existingIds.has(rec.id)) updated.push(rec);
            }
            return updated;
          });
          void enqueueTaskWrite(() => putTasks(restored)).then(() => bumpLocalRevision());
          pushToast(
            restored.length > 1 ? `Restored ${restored.length} tasks.` : 'Task restored.',
            'success',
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
    [applyTasksUpdate, bumpLocalRevision, dismissToast, enqueueTaskWrite, pushToast],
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
      const prevMode = settings.viewMode;
      const next = { ...settings, viewMode: mode };
      setSettings(next);
      await saveSettings(next);
      trackEvent({
        name: 'view_switched',
        props: { from: prevMode, to: mode, total_tasks: liveMap.size },
      });
    },
    [liveMap.size, settings],
  );

  // Sync theme class on <html> and mirror in localStorage for flash-free startup
  useEffect(() => {
    const isDark = settings.theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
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

  const toggleAutoArchiveCompletedRoots = useCallback(async () => {
    const next = {
      ...settings,
      autoArchiveCompletedRoots: !settings.autoArchiveCompletedRoots,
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

  // Core Google Drive sync runner (shared by manual sync, refresh login, and auto-sync)
  const performDriveSync = useCallback(
    async (opts?: {
      silent?: boolean;
      allowAuthPrompt?: boolean;
      skipUploadIfUnchanged?: boolean;
      overrideToken?: string;
      profilePatch?: Partial<SyncMeta>;
    }) => {
      const silent = opts?.silent ?? false;
      const allowAuthPrompt = opts?.allowAuthPrompt ?? true;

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
        let token = opts?.overrideToken ?? accessToken?.token;
        let profilePatch: Partial<SyncMeta> = opts?.profilePatch ?? {};
        const isExpired = !opts?.overrideToken && (!accessToken || accessToken.expiresAt <= Date.now());
        if (!token || isExpired) {
          if (!allowAuthPrompt) {
            return;
          }
          const metaBeforeAuth = syncMetaRef.current;
          const res = await requestGoogleAccessToken('', metaBeforeAuth.connectedEmail);
          profilePatch = await verifyAndBindDriveAccount(res.accessToken, metaBeforeAuth);
          token = res.accessToken;
          const nextSession = { token: res.accessToken, expiresAt: res.expiresAt };
          setAccessToken(nextSession);
          void saveDriveSession(nextSession);
          setNowMs(Date.now());
        } else if (!syncMetaRef.current.connectedEmail && !profilePatch.connectedEmail) {
          // Backfill account profile for sessions connected before this update
          profilePatch = await verifyAndBindDriveAccount(token, syncMetaRef.current);
        }

        // Capture latest local state & revision right before the network roundtrip
        const epochAtStart = syncEpochRef.current;
        const metaAtStart = syncMetaRef.current;
        const revisionAtStart = metaAtStart.localRevision;
        const localTasksAtStart = tasksRef.current;
        const hasPendingLocalAtStart = metaAtStart.localRevision > metaAtStart.lastSyncedRevision;

        const outcome = await syncWithGoogleDrive(token, localTasksAtStart, metaAtStart, {
          skipUploadIfUnchanged: Boolean(opts?.skipUploadIfUnchanged && !hasPendingLocalAtStart),
        });

        // Abort committing if the user disconnected, wiped, or imported a backup mid-sync
        if (syncEpochRef.current !== epochAtStart) {
          return;
        }

        let extraCyclesBroken = 0;
        let extraOrphansPromoted = 0;
        let extraConflictsResolved = 0;

        if (outcome.direction !== 'unchanged') {
          await enqueueTaskWrite(async () => {
            if (syncEpochRef.current !== epochAtStart) return;
            // Re-merge against the latest local tasks so any task created, edited, archived,
            // or deleted while the sync was in flight is preserved rather than overwritten.
            const reconciled = reconcileInFlightSync(tasksRef.current, outcome.tasks);
            extraCyclesBroken = reconciled.cyclesBroken;
            extraOrphansPromoted = reconciled.orphansPromoted;
            extraConflictsResolved = reconciled.conflictsResolved;
            tasksRef.current = reconciled.merged;
            setTasks(reconciled.merged);
            await replaceAllTasks(reconciled.merged);
          });
        }

        if (syncEpochRef.current !== epochAtStart) {
          return;
        }

        // Functional update preserves any localRevision increments made during the in-flight sync,
        // ensuring hasUnsyncedChanges stays true so auto-sync pushes those edits right away.
        await applySyncMetaUpdate((prev) => ({
          ...prev,
          ...profilePatch,
          ...outcome.metaPatch,
          lastError: null,
          lastErrorKind: null,
          lastSyncedRevision: Math.max(prev.lastSyncedRevision, revisionAtStart),
        }));

        const totalCyclesBroken = outcome.cyclesBroken + extraCyclesBroken;
        const totalOrphansPromoted = outcome.orphansPromoted + extraOrphansPromoted;
        const totalConflictsResolved = outcome.conflictsResolved + extraConflictsResolved;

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
            outcome.direction === 'created'
              ? 'Created backup in Google Drive app folder.'
              : 'Synced with Google Drive.',
            'success',
          );
        }

        trackEvent({
          name: 'drive_sync_completed',
          props: {
            direction: outcome.direction,
            conflict_resolved: totalConflictsResolved > 0,
            cycles_broken: totalCyclesBroken,
          },
        });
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
        // Always surface non-network errors via toast so the user notices backup failures
        if (!networkErr || !silent) {
          pushToast(message, networkErr ? 'warning' : 'error');
        }
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [accessToken, applySyncMetaUpdate, enqueueTaskWrite, pushToast, verifyAndBindDriveAccount],
  );

  const runDriveSync = useCallback(async () => {
    await performDriveSync({ silent: false, allowAuthPrompt: true, skipUploadIfUnchanged: false });
  }, [performDriveSync]);

  const refreshDriveSession = useCallback(async () => {
    if (!isGoogleSyncConfigured()) {
      pushToast('Google Drive sync is not configured for this build.', 'warning');
      return;
    }
    try {
      const res = await requestGoogleAccessToken('', syncMeta.connectedEmail);
      const profilePatch = await verifyAndBindDriveAccount(res.accessToken, syncMeta);
      const nextSession = { token: res.accessToken, expiresAt: res.expiresAt };
      setAccessToken(nextSession);
      await saveDriveSession(nextSession);
      setNowMs(Date.now());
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
      const res = await requestGoogleAccessToken('consent', syncMeta.connectedEmail);
      const profilePatch = await verifyAndBindDriveAccount(res.accessToken, syncMeta);
      const nextSession = { token: res.accessToken, expiresAt: res.expiresAt };
      setAccessToken(nextSession);
      await saveDriveSession(nextSession);
      setNowMs(Date.now());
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
    await applySyncMetaUpdate(() => ({ ...DEFAULT_SYNC_META }));
    pushToast('Disconnected Google Drive. Local tasks remain intact.', 'info');
  }, [accessToken, applySyncMetaUpdate, pushToast]);

  // Auto-sync 1: Debounced push (~4s) after local edits while session is active
  // Waits until any in-flight sync finishes so edits made during sync are pushed right after.
  useEffect(() => {
    if (
      !loaded ||
      !settings.autoSyncEnabled ||
      !isDriveConnected ||
      !hasUnsyncedChanges ||
      isSyncing
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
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
    syncMeta.localRevision,
    performDriveSync,
  ]);

  // Auto-sync 2: Configurable periodic poll (default 10s) while tab is visible + focus/online/offline hooks
  useEffect(() => {
    if (!loaded || !settings.autoSyncEnabled || !isDriveConnected) return;

    const triggerBackgroundSync = () => {
      if (document.visibilityState !== 'visible') return;
      const meta = syncMetaRef.current;
      const pendingLocal = meta.localRevision > meta.lastSyncedRevision;
      void performDriveSync({
        silent: true,
        allowAuthPrompt: false,
        skipUploadIfUnchanged: !pendingLocal,
      });
    };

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
    applySyncMetaUpdate,
    performDriveSync,
  ]);

  const deleteDriveBackup = useCallback(async () => {
    if (!isGoogleSyncConfigured()) return;
    if (!syncMeta.driveFileId) {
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
        const res = await requestGoogleAccessToken('', syncMeta.connectedEmail);
        await verifyAndBindDriveAccount(res.accessToken, syncMeta);
        token = res.accessToken;
      }
      await deleteRemoteDbFile(token, syncMeta.driveFileId);
      // Disconnect & revoke token so auto-sync does not immediately re-create db.json
      syncEpochRef.current += 1;
      revokeGoogleAccessToken(token);
      setAccessToken(null);
      await saveDriveSession(null);
      await applySyncMetaUpdate(() => ({ ...DEFAULT_SYNC_META }));
      pushToast('Deleted Google Drive backup and disconnected Drive.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to delete Drive backup.', 'error');
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [accessToken, applySyncMetaUpdate, pushToast, syncMeta, verifyAndBindDriveAccount]);

  // Local JSON Backup & Restore
  const exportSnapshotJson = useCallback((): string => {
    const snapshot: DbSnapshot = {
      version: 1,
      exportedAt: Date.now(),
      tasks: tasksRef.current.filter((t) => t.deletedAt === null),
    };
    return JSON.stringify(snapshot, null, 2);
  }, []);

  const importSnapshotJson = useCallback(
    async (rawJson: string) => {
      const { snapshot, cyclesBroken, orphansPromoted } = parseAndValidateSnapshotJson(rawJson);
      syncEpochRef.current += 1;
      applyTasksUpdate(() => snapshot.tasks);
      await enqueueTaskWrite(() => replaceAllTasks(snapshot.tasks));
      await bumpLocalRevision();

      const liveCount = snapshot.tasks.filter((t) => !t.deletedAt).length;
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
    const sample = createSampleTasks();
    syncEpochRef.current += 1;
    let nextTasks: Task[];
    if (syncMetaRef.current.driveFileId) {
      const now = Date.now();
      const tombstones = tasksRef.current.map((t) =>
        t.deletedAt === null ? toScrubbedTombstone(t, now) : t,
      );
      nextTasks = [...tombstones, ...sample];
    } else {
      nextTasks = sample;
    }
    applyTasksUpdate(() => nextTasks);
    await enqueueTaskWrite(() => replaceAllTasks(nextTasks));
    setCollapsedIds(new Set());
    await bumpLocalRevision();
    pushToast('Loaded sample task tree.', 'info');
  }, [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, pushToast]);

  const wipeAllTasks = useCallback(async () => {
    syncEpochRef.current += 1;
    if (syncMetaRef.current.driveFileId) {
      const now = Date.now();
      const tombstones = tasksRef.current.map((t) =>
        t.deletedAt === null ? toScrubbedTombstone(t, now) : t,
      );
      applyTasksUpdate(() => tombstones);
      await enqueueTaskWrite(() => replaceAllTasks(tombstones));
      setCollapsedIds(new Set());
      await bumpLocalRevision();
      pushToast('Cleared all tasks (sync to propagate deletion to Google Drive).', 'info');
    } else {
      applyTasksUpdate(() => []);
      await enqueueTaskWrite(() => clearAllTasks());
      setCollapsedIds(new Set());
      await bumpLocalRevision();
      pushToast('Cleared all local tasks.', 'info');
    }
  }, [applyTasksUpdate, bumpLocalRevision, enqueueTaskWrite, pushToast]);

  return {
    loaded,
    tasks,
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
    collapsedIds,
    searchQuery,
    setSearchQuery,
    toasts,
    dismissToast,
    createTask,
    updateTask,
    toggleTaskCompleted,
    archiveTask,
    unarchiveTask,
    reparentTask,
    deleteTaskWithStrategy,
    toggleCollapse,
    expandAll,
    collapseAllParents,
    setViewMode,
    setTheme,
    toggleTheme,
    setFabPosition,
    toggleAutoArchiveCompletedRoots,
    toggleAutoSync,
    setSyncIntervalSeconds,
    toggleAnalytics,
    runDriveSync,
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
