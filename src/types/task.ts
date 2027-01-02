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

export type ListSyncMode = 'local' | 'personal-drive' | 'shared-drive';

export type ListRole = 'owner' | 'writer' | 'reader';

export interface ListCollaborator {
  permissionId?: string;
  email: string;
  name: string | null;
  picture: string | null;
  role: ListRole;
}

export interface ListBehaviorSettings {
  /** Automatically archive root tasks when marked completed */
  autoArchiveCompletedRoots: boolean;
  /** Automatically archive subtasks when marked completed */
  autoArchiveCompletedSubtasks: boolean;
  /** Suggest matching archived tasks during creation so they can be reopened and reused */
  reuseArchivedTasks: boolean;
}

export interface TaskList {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  role: ListRole;
  syncMode: ListSyncMode;
  /** Per-list task behavior settings (synced for shared lists; owner-editable) */
  settings?: ListBehaviorSettings;
  /** Google Drive file ID for this list's JSON file */
  driveFileId: string | null;
  /** Last known ETag from Google Drive for If-Match concurrency control */
  driveEtag: string | null;
  /** Epoch ms of last successful sync for this list */
  lastSyncedAt: number | null;
  /** Local revision counter incremented on every local mutation to this list */
  localRevision: number;
  /** Value of localRevision at last successful sync */
  lastSyncedRevision: number;
  /** True when background sync pulled new changes while this list was inactive */
  hasUnreadUpdates: boolean;
  /** Collaborator emails (cached locally for display) */
  sharedWith?: string[];
  /** Live collaborator profiles fetched from Google Drive permissions (never stored in db.json) */
  collaborators?: ListCollaborator[];
}

export interface Task {
  id: string;
  /** Owning TaskList ID (defaults to 'default' for legacy single-list records) */
  listId?: string;
  parentId: string | null;
  title: string;
  notes?: string;
  completed: boolean;
  priority: Priority;
  /** ISO date string (YYYY-MM-DD) or null */
  dueDate: string | null;
  /** Optional assignee email for shared lists (scrubbed on delete) */
  assigneeEmail?: string | null;
  /** Optional manual sort order within the same priority & dueDate group (persisted & synced) */
  sortOrder?: number;
  /** Epoch milliseconds */
  createdAt: number;
  /** Epoch milliseconds (used for LWW merge) */
  updatedAt: number;
  /** Epoch milliseconds when task was marked completed, or null */
  completedAt?: number | null;
  /** Epoch milliseconds when task was archived, or null if active */
  archivedAt?: number | null;
  /** Number of times this task has been opened (starts at 1 on creation, increments on unarchive) */
  openCount?: number;
  /** Number of times this task has been closed/archived (starts at 0, increments on archive) */
  closedCount?: number;
  /** Epoch milliseconds of the most recent archive/close (preserved across reopens) */
  lastClosedAt?: number | null;
  /** Soft-delete tombstone epoch milliseconds, or null if active */
  deletedAt: number | null;
}

export interface DbSnapshot {
  version: 1;
  listId?: string;
  listName?: string;
  listSettings?: ListBehaviorSettings;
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
  /** Currently selected list ID */
  activeListId: string;
  /** Default view on startup */
  viewMode: ViewMode;
  /** UI color theme */
  theme: ThemeMode;
  /** Mobile floating Add Task button side */
  fabPosition: FabPosition;
  /** Hide info & success notification toasts (errors & warnings still appear) */
  hideToasts: boolean;
  /** Shake mobile device to open the Report a Bug dialog */
  shakeToReportBug: boolean;
  /** Automatically archive root tasks when marked completed */
  autoArchiveCompletedRoots: boolean;
  /** Automatically archive subtasks when marked completed */
  autoArchiveCompletedSubtasks: boolean;
  /** Suggest matching archived tasks during creation so they can be reopened and reused */
  reuseArchivedTasks: boolean;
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
