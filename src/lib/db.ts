import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  AppSettings,
  ListBehaviorSettings,
  SyncMeta,
  Task,
  TaskList,
} from '../types/task';

interface TaskGraphDB extends DBSchema {
  tasks: {
    key: string;
    value: Task;
    indexes: {
      'by-parent': string;
      'by-updated': number;
    };
  };
  meta: {
    key: string;
    value: unknown;
  };
}

const DB_NAME = 'taskgraph-db';
const DB_VERSION = 1;

const SYNC_META_KEY = 'syncMeta';
const SETTINGS_KEY = 'settings';
const DRIVE_SESSION_KEY = 'driveSession';
const TASK_LISTS_KEY = 'taskLists';

export const DEFAULT_LIST_ID = 'default';

export const DEFAULT_LIST_SETTINGS: ListBehaviorSettings = {
  autoArchiveCompletedRoots: true,
  autoArchiveCompletedSubtasks: false,
  reuseArchivedTasks: false,
};

export function createDefaultTaskList(
  legacyMeta?: Partial<SyncMeta>,
  initialSettings?: Partial<ListBehaviorSettings>,
): TaskList {
  const now = Date.now();
  return {
    id: DEFAULT_LIST_ID,
    name: 'Personal',
    createdAt: now,
    updatedAt: now,
    role: 'owner',
    syncMode: 'personal-drive',
    settings: { ...DEFAULT_LIST_SETTINGS, ...initialSettings },
    driveFileId: legacyMeta?.driveFileId ?? null,
    driveEtag: legacyMeta?.driveEtag ?? null,
    lastSyncedAt: legacyMeta?.lastSyncedAt ?? null,
    localRevision: legacyMeta?.localRevision ?? 0,
    lastSyncedRevision: legacyMeta?.lastSyncedRevision ?? 0,
    hasUnreadUpdates: false,
  };
}

export interface PersistedDriveSession {
  token: string;
  expiresAt: number;
  /** Granted OAuth scopes for this token (e.g. drive.appdata, drive.file) */
  scopes?: string[];
}

export const DEFAULT_SYNC_META: SyncMeta = {
  driveFileId: null,
  driveEtag: null,
  lastSyncedAt: null,
  localRevision: 0,
  lastSyncedRevision: 0,
  connectedEmail: null,
  connectedName: null,
  connectedPicture: null,
  lastError: null,
  lastErrorKind: null,
};

export const DEFAULT_SETTINGS: AppSettings = {
  activeListId: DEFAULT_LIST_ID,
  viewMode: 'graph',
  theme: 'light',
  fabPosition: 'right',
  hideToasts: false,
  shakeToReportBug: false,
  autoArchiveCompletedRoots: true,
  autoArchiveCompletedSubtasks: false,
  reuseArchivedTasks: false,
  autoSyncEnabled: true,
  syncIntervalSeconds: 10,
  // TODO(phase-2): Wire to PostHog Cloud (EU) anonymous analytics.
  // Must stay false by default and NOT be treated as consent in Phase 2 (use a versioned consent flag).
  analyticsEnabled: false,
  seeded: false,
};

let dbPromise: Promise<IDBPDatabase<TaskGraphDB>> | null = null;

function getDb(): Promise<IDBPDatabase<TaskGraphDB>> {
  if (!dbPromise) {
    dbPromise = openDB<TaskGraphDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('tasks')) {
          const store = db.createObjectStore('tasks', { keyPath: 'id' });
          // IndexedDB can't index null directly, so callers treat empty string or filter in-memory;
          // indexing non-null parentId still speeds up child lookups when needed.
          store.createIndex('by-parent', 'parentId');
          store.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta');
        }
      },
    });
  }
  return dbPromise;
}

export async function getAllTasks(): Promise<Task[]> {
  const db = await getDb();
  return db.getAll('tasks');
}

export async function putTask(task: Task): Promise<void> {
  const db = await getDb();
  await db.put('tasks', task);
}

export async function putTasks(tasks: Task[]): Promise<void> {
  if (tasks.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('tasks', 'readwrite');
  for (const task of tasks) {
    tx.store.put(task);
  }
  await tx.done;
}

export async function replaceAllTasks(tasks: Task[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('tasks', 'readwrite');
  await tx.store.clear();
  for (const task of tasks) {
    tx.store.put(task);
  }
  await tx.done;
}

export async function clearAllTasks(): Promise<void> {
  const db = await getDb();
  await db.clear('tasks');
}

export async function getSyncMeta(): Promise<SyncMeta> {
  const db = await getDb();
  const saved = (await db.get('meta', SYNC_META_KEY)) as Partial<SyncMeta> | undefined;
  return { ...DEFAULT_SYNC_META, ...saved };
}

export async function saveSyncMeta(meta: SyncMeta): Promise<void> {
  const db = await getDb();
  await db.put('meta', meta, SYNC_META_KEY);
}

export async function getSettings(): Promise<AppSettings> {
  const db = await getDb();
  const saved = (await db.get('meta', SETTINGS_KEY)) as Partial<AppSettings> | undefined;
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const db = await getDb();
  await db.put('meta', settings, SETTINGS_KEY);
}

export async function getDriveSession(): Promise<PersistedDriveSession | null> {
  const db = await getDb();
  const saved = (await db.get('meta', DRIVE_SESSION_KEY)) as
    | Partial<PersistedDriveSession>
    | undefined;
  if (
    !saved ||
    typeof saved.token !== 'string' ||
    saved.token.length === 0 ||
    typeof saved.expiresAt !== 'number' ||
    !Number.isFinite(saved.expiresAt)
  ) {
    return null;
  }
  if (saved.expiresAt <= Date.now()) {
    await db.delete('meta', DRIVE_SESSION_KEY);
    return null;
  }
  return {
    token: saved.token,
    expiresAt: saved.expiresAt,
    ...(Array.isArray(saved.scopes) ? { scopes: saved.scopes } : {}),
  };
}

export async function saveDriveSession(session: PersistedDriveSession | null): Promise<void> {
  const db = await getDb();
  if (!session) {
    await db.delete('meta', DRIVE_SESSION_KEY);
    return;
  }
  await db.put('meta', session, DRIVE_SESSION_KEY);
}

export async function getTaskLists(): Promise<TaskList[] | null> {
  const db = await getDb();
  const saved = (await db.get('meta', TASK_LISTS_KEY)) as TaskList[] | undefined;
  if (!Array.isArray(saved) || saved.length === 0) return null;
  return saved;
}

export async function saveTaskLists(lists: TaskList[]): Promise<void> {
  const db = await getDb();
  await db.put('meta', lists, TASK_LISTS_KEY);
}
