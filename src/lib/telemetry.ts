/**
 * Anonymous, cookieless product metrics powered by GoatCounter.
 *
 * Privacy invariants:
 * - Only fixed, structural event paths are ever sent (never task titles, notes,
 *   list names, collaborator emails, or any user-entered content).
 * - Sets zero cookies and writes nothing to localStorage or IndexedDB.
 * - Silently no-ops when offline, blocked by an ad blocker, or when count.js is unavailable.
 *
 * See docs/telemetry.md for the full catalog of instrumented events and their purposes.
 */

export const TELEMETRY_EVENTS = {
  // Core task engagement
  'task/created/graph/root': 'Task created (Graph · root)',
  'task/created/graph/subtask': 'Task created (Graph · subtask)',
  'task/created/list/root': 'Task created (List · root)',
  'task/created/list/subtask': 'Task created (List · subtask)',
  'task/completed': 'Task completed',
  'task/reopened-archived': 'Archived task reopened & reused',
  'task/reparented/graph': 'Task reparented (Graph drag & drop)',
  'task/reparented/list': 'Task reparented (List drag & drop)',
  'task/deleted/single': 'Task deleted (single)',
  'task/deleted/promote': 'Parent task deleted (promote subtasks)',
  'task/deleted/cascade': 'Parent task deleted (cascade subtree)',
  'task/notes-with-markdown': 'Task saved with Markdown links/images',

  // Multi-list & collaboration
  'list/created/personal': 'Personal list created',
  'list/created/shared': 'Shared Drive list created',
  'list/shared-invite': 'Collaborator invited to list',
  'list/joined-shared': 'Joined shared list via Picker',
  'list/switched': 'Switched active list',
  'list/behavior/subtask-archive-on': 'Enabled auto-archive subtasks (list)',
  'list/behavior/reuse-archived-on': 'Enabled reuse archived tasks (list)',

  // Cloud sync & data portability
  'sync/connected': 'Connected Google Drive sync',
  'sync/disconnected': 'Disconnected Google Drive sync',
  'sync/manual': 'Manual Google Drive sync',
  'backup/exported': 'Exported local JSON backup',
  'backup/imported': 'Imported local JSON backup',

  // PWA adoption & views
  'pwa/installed': 'PWA installed',
  'pwa/launch-standalone': 'Launched as installed PWA',
  'view/switched/graph': 'Switched to Graph view',
  'view/switched/list': 'Switched to List view',
} as const;

export type TelemetryEventPath = keyof typeof TELEMETRY_EVENTS;

function sendToGoatCounter(path: TelemetryEventPath): boolean {
  if (typeof window === 'undefined') return false;
  const countFn = window.goatcounter?.count;
  if (typeof countFn !== 'function') return false;
  try {
    countFn({
      path,
      title: TELEMETRY_EVENTS[path],
      event: true,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Send an anonymous custom event to GoatCounter.
 * When `retryOnLoad` is true (used for startup events like standalone PWA launch),
 * waits briefly for the async GoatCounter script to finish loading if needed.
 */
export function trackEvent(path: TelemetryEventPath, options?: { retryOnLoad?: boolean }): void {
  if (sendToGoatCounter(path)) return;
  if (!options?.retryOnLoad || typeof window === 'undefined') return;

  const attempt = () => {
    sendToGoatCounter(path);
  };
  if (document.readyState === 'complete') {
    window.setTimeout(attempt, 1500);
  } else {
    window.addEventListener('load', () => window.setTimeout(attempt, 500), { once: true });
  }
}
