export type Priority = 'high' | 'medium' | 'low' | 'none';

export type ViewMode = 'graph' | 'list';

export type ThemeMode = 'light' | 'dark';

export type FabPosition = 'left' | 'right';

/**
 * Derived display state following strict precedence rules (spec §5B):
 * 1. completed: task itself has completed === true (green + strikethrough)
 * 2. parent-completed: task is undone, but an ancestor has completed === true (amber + strikethrough)
 * 3. overdue: task is active and dueDate < now (red)
 * 4. active: default neutral state
 */
export type VisualState = 'completed' | 'parent-completed' | 'overdue' | 'active';

export interface Task {
  id: string;
  parentId: string | null;
  title: string;
  notes?: string;
  completed: boolean;
  priority: Priority;
  /** ISO date string (YYYY-MM-DD) or null */
  dueDate: string | null;
  /** Epoch milliseconds */
  createdAt: number;
  /** Epoch milliseconds (used for LWW merge) */
  updatedAt: number;
  /** Epoch milliseconds when task was marked completed, or null */
  completedAt?: number | null;
  /** Epoch milliseconds when root task was archived, or null if active */
  archivedAt?: number | null;
  /** Soft-delete tombstone epoch milliseconds, or null if active */
  deletedAt: number | null;
}

export interface DbSnapshot {
  version: 1;
  exportedAt: number;
  tasks: Task[];
}

export type SyncStatusKind =
  | 'local'
  | 'connected'
  | 'expiring'
  | 'expired'
  | 'syncing'
  | 'network-error'
  | 'error';

export type SyncErrorKind = 'network' | 'other' | null;

export interface SyncMeta {
  /** Drive file ID for db.json in appDataFolder */
  driveFileId: string | null;
  /** Last known ETag from Google Drive for If-Match concurrency control */
  driveEtag: string | null;
  /** Epoch ms of last successful sync */
  lastSyncedAt: number | null;
  /** Local revision counter incremented on every local mutation */
  localRevision: number;
  /** Value of localRevision at last successful sync */
  lastSyncedRevision: number;
  /** User identity (kept strictly in local UI state/IndexedDB, never sent to telemetry) */
  connectedEmail: string | null;
  connectedName: string | null;
  connectedPicture: string | null;
  /** Last error message if sync failed */
  lastError: string | null;
  /** Categorizes the last sync error to distinguish network failures from Drive/API errors */
  lastErrorKind: SyncErrorKind;
}

export interface AppSettings {
  /** Default view on startup */
  viewMode: ViewMode;
  /** UI color theme */
  theme: ThemeMode;
  /** Mobile floating Add Task button side */
  fabPosition: FabPosition;
  /** Automatically archive root tasks when marked completed */
  autoArchiveCompletedRoots: boolean;
  /** Automatically sync with Google Drive while session is active */
  autoSyncEnabled: boolean;
  /** Auto-sync polling interval in seconds (default 10s) */
  syncIntervalSeconds: number;
  /** TODO(phase-2): PostHog Cloud (EU) anonymous analytics opt-out toggle */
  analyticsEnabled: boolean;
  /** Whether initial sample tasks have been seeded */
  seeded: boolean;
}

export interface MergeResult {
  merged: Task[];
  cyclesBroken: number;
  orphansPromoted: number;
  conflictsResolved: number;
}

export interface DeleteSubtreeStrategy {
  mode: 'cascade' | 'promote';
}
