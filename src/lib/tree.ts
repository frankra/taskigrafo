import type { MergeResult, Priority, Task, VisualState } from '../types/task';

/**
 * Generate a unique task ID that works in both secure contexts (HTTPS/localhost)
 * and non-secure LAN origins (e.g., testing on mobile over http://192.168.x.x).
 */
export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export const PRIORITY_RANK: Record<Priority, number> = {
  high: 0,
  medium: 1,
  low: 2,
  none: 3,
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  none: 'None',
};

/**
 * Return today's local date as YYYY-MM-DD for consistent due-date comparisons.
 */
export function getLocalTodayISO(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Check whether an ISO date (YYYY-MM-DD) or full ISO timestamp is strictly before now.
 * Date-only strings (YYYY-MM-DD) are considered overdue once the local day has passed.
 */
export function isDueDateOverdue(dueDate: string | null, now: Date = new Date()): boolean {
  if (!dueDate) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return dueDate < getLocalTodayISO(now);
  }
  const parsed = Date.parse(dueDate);
  if (Number.isNaN(parsed)) return false;
  return parsed < now.getTime();
}

/**
 * Human-friendly relative label for a YYYY-MM-DD due date.
 */
export function formatDueDate(dueDate: string | null, now: Date = new Date()): string {
  if (!dueDate) return '';
  const todayStr = getLocalTodayISO(now);
  if (dueDate === todayStr) return 'Today';

  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dueDate === getLocalTodayISO(tomorrow)) return 'Tomorrow';

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (dueDate === getLocalTodayISO(yesterday)) return 'Yesterday';

  const parts = dueDate.split('-').map(Number);
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return dt.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: dt.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    });
  }
  return dueDate;
}

/**
 * Deterministic sibling comparator:
 * 1. Priority rank: high > medium > low > none
 * 2. Due date tie-breaker: earliest first; undated tasks sort after dated tasks
 * 3. Manual sortOrder (falls back to createdAt ascending for legacy/unordered tasks)
 * 4. Stable fallback: createdAt ascending, then id ascending
 */
export function compareTasks(a: Task, b: Task): number {
  const rankDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (rankDiff !== 0) return rankDiff;

  const aDue = a.dueDate;
  const bDue = b.dueDate;
  if (aDue && bDue) {
    if (aDue < bDue) return -1;
    if (aDue > bDue) return 1;
  } else if (aDue && !bDue) {
    return -1;
  } else if (!aDue && bDue) {
    return 1;
  }

  const aOrder = a.sortOrder ?? a.createdAt;
  const bOrder = b.sortOrder ?? b.createdAt;
  if (aOrder !== bOrder) return aOrder - bOrder;

  const createdDiff = a.createdAt - b.createdAt;
  if (createdDiff !== 0) return createdDiff;

  return a.id.localeCompare(b.id);
}

/**
 * Build a Map<id, Task> of non-deleted (live) tasks only.
 */
export function buildLiveTaskMap(tasks: Task[]): Map<string, Task> {
  const map = new Map<string, Task>();
  for (const t of tasks) {
    if (t.deletedAt === null) {
      map.set(t.id, t);
    }
  }
  return map;
}

/**
 * Return true if the task itself or any of its ancestors has `archivedAt` set.
 * Descendants of an archived task inherit archived status implicitly.
 */
export function isTaskArchived(taskId: string, liveMap: Map<string, Task>): boolean {
  const visited = new Set<string>();
  let currId: string | null = taskId;
  while (currId !== null && !visited.has(currId)) {
    visited.add(currId);
    const node = liveMap.get(currId);
    if (!node) return false;
    if (node.archivedAt != null) return true;
    currId = node.parentId;
  }
  return false;
}

/**
 * Partition live (non-deleted) tasks into active tasks vs archived tasks (archived roots + their subtrees).
 */
export function partitionTasksByArchive(tasks: Task[]): {
  activeTasks: Task[];
  archivedTasks: Task[];
} {
  const liveMap = buildLiveTaskMap(tasks);
  const activeTasks: Task[] = [];
  const archivedTasks: Task[] = [];
  for (const task of liveMap.values()) {
    if (isTaskArchived(task.id, liveMap)) {
      archivedTasks.push(task);
    } else {
      activeTasks.push(task);
    }
  }
  return { activeTasks, archivedTasks };
}

/**
 * Build adjacency list mapping parentId (or null for root) -> sorted live child Tasks.
 * Any live task whose parentId is missing/deleted is treated as a root (orphan guard for display).
 */
export function buildChildrenMap(tasks: Task[]): Map<string | null, Task[]> {
  const liveMap = buildLiveTaskMap(tasks);
  const childrenMap = new Map<string | null, Task[]>();

  for (const task of liveMap.values()) {
    const effectiveParentId =
      task.parentId !== null && liveMap.has(task.parentId) ? task.parentId : null;
    const list = childrenMap.get(effectiveParentId);
    if (list) {
      list.push(task);
    } else {
      childrenMap.set(effectiveParentId, [task]);
    }
  }

  for (const list of childrenMap.values()) {
    list.sort(compareTasks);
  }

  return childrenMap;
}

/**
 * Compute derived visual state for a task (spec §5B).
 * Precedence:
 * 1. completed === true -> 'completed' (green + strikethrough)
 * 2. any ancestor completed === true -> 'parent-completed' (amber + strikethrough)
 * 3. active and dueDate < now -> 'overdue' (red)
 * 4. default -> 'active'
 */
export function getDerivedVisualState(
  task: Task,
  liveMap: Map<string, Task>,
  now: Date = new Date(),
): VisualState {
  if (task.completed) return 'completed';

  const visited = new Set<string>([task.id]);
  let cursorParentId = task.parentId;
  while (cursorParentId !== null) {
    if (visited.has(cursorParentId)) break; // cycle guard
    visited.add(cursorParentId);
    const parent = liveMap.get(cursorParentId);
    if (!parent) break;
    if (parent.completed) return 'parent-completed';
    cursorParentId = parent.parentId;
  }

  if (isDueDateOverdue(task.dueDate, now)) return 'overdue';
  return 'active';
}

/**
 * Precompute derived visual states for all live tasks in one pass (with memoization).
 */
export function computeAllVisualStates(
  tasks: Task[],
  now: Date = new Date(),
): Map<string, VisualState> {
  const liveMap = buildLiveTaskMap(tasks);
  const result = new Map<string, VisualState>();
  for (const task of liveMap.values()) {
    result.set(task.id, getDerivedVisualState(task, liveMap, now));
  }
  return result;
}

/**
 * Return the ancestor chain from root down to the given task (inclusive).
 */
export function getBreadcrumbPath(taskId: string | null, liveMap: Map<string, Task>): Task[] {
  if (taskId === null) return [];
  const path: Task[] = [];
  const visited = new Set<string>();
  let curr: Task | undefined = liveMap.get(taskId);
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    path.push(curr);
    curr = curr.parentId ? liveMap.get(curr.parentId) : undefined;
  }
  path.reverse();
  return path;
}

/**
 * Check if moving `taskId` under `newParentId` would introduce a cycle.
 */
export function wouldCreateCycle(
  taskId: string,
  newParentId: string | null,
  liveMap: Map<string, Task>,
): boolean {
  if (newParentId === null) return false;
  if (newParentId === taskId) return true;

  const visited = new Set<string>();
  let currId: string | null = newParentId;
  while (currId !== null) {
    if (currId === taskId) return true;
    if (visited.has(currId)) break;
    visited.add(currId);
    currId = liveMap.get(currId)?.parentId ?? null;
  }
  return false;
}

/**
 * Collect all descendant IDs of a given task (excluding the task itself).
 */
export function getDescendantIds(
  rootId: string,
  childrenMap: Map<string | null, Task[]>,
): string[] {
  const ids: string[] = [];
  const stack = [...(childrenMap.get(rootId) ?? [])];
  const visited = new Set<string>([rootId]);

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    ids.push(node.id);
    const kids = childrenMap.get(node.id);
    if (kids) {
      for (const k of kids) stack.push(k);
    }
  }
  return ids;
}

/**
 * Count direct and total descendants of a task, plus how many direct/total are completed.
 */
export function getSubtreeStats(
  taskId: string,
  childrenMap: Map<string | null, Task[]>,
): { directCount: number; totalCount: number; completedCount: number } {
  const direct = childrenMap.get(taskId) ?? [];
  let totalCount = 0;
  let completedCount = 0;
  const stack = [...direct];
  const visited = new Set<string>([taskId]);

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (visited.has(node.id)) continue;
    visited.add(node.id);
    totalCount += 1;
    if (node.completed) completedCount += 1;
    const kids = childrenMap.get(node.id);
    if (kids) {
      for (const k of kids) stack.push(k);
    }
  }

  return { directCount: direct.length, totalCount, completedCount };
}

/**
 * Compute valid candidate parent tasks when editing/reparenting a task
 * (excludes self, all descendants, and archived tasks to preserve tree invariants).
 */
export function getValidParentOptions(
  taskId: string | null,
  tasks: Task[],
): { task: Task; depth: number }[] {
  const { activeTasks } = partitionTasksByArchive(tasks);
  const childrenMap = buildChildrenMap(activeTasks);
  const excluded = new Set<string>();
  if (taskId !== null) {
    excluded.add(taskId);
    for (const d of getDescendantIds(taskId, childrenMap)) {
      excluded.add(d);
    }
  }

  const options: { task: Task; depth: number }[] = [];
  const stack: { parentId: string | null; depth: number }[] = [{ parentId: null, depth: 0 }];
  const visited = new Set<string>();

  while (stack.length > 0) {
    const { parentId, depth } = stack.pop()!;
    const kids = childrenMap.get(parentId) ?? [];
    for (let i = kids.length - 1; i >= 0; i -= 1) {
      const k = kids[i];
      if (excluded.has(k.id) || visited.has(k.id)) continue;
      visited.add(k.id);
      options.push({ task: k, depth });
      stack.push({ parentId: k.id, depth: depth + 1 });
    }
  }
  return options;
}

/**
 * Filter live tasks by search query, keeping matching tasks and all of their ancestors
 * so the hierarchy stays intact in both Graph and List views.
 */
export function getVisibleTaskIdsForSearch(tasks: Task[], query: string): Set<string> | null {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return null;

  const liveMap = buildLiveTaskMap(tasks);
  const visible = new Set<string>();

  for (const task of liveMap.values()) {
    const titleMatch = task.title.toLowerCase().includes(trimmed);
    const notesMatch = (task.notes ?? '').toLowerCase().includes(trimmed);
    if (titleMatch || notesMatch) {
      visible.add(task.id);
      // Include ancestors to preserve hierarchy path
      let parentId = task.parentId;
      const guard = new Set<string>([task.id]);
      while (parentId !== null && !guard.has(parentId)) {
        guard.add(parentId);
        const parent = liveMap.get(parentId);
        if (!parent) break;
        visible.add(parent.id);
        parentId = parent.parentId;
      }
    }
  }

  return visible;
}

/**
 * Deterministic LWW merge + post-merge cycle detection + orphan guard (spec §5D).
 *
 * Rules:
 * 1. Merge each task ID by latest `updatedAt` (preserving `deletedAt` tombstones).
 *    On exact timestamp tie, prefer the deleted tombstone (conservative) or lexicographically higher title? Actually deleted tombstone wins tie to avoid resurrection.
 * 2. Orphan guard: if a live task's parentId points to a missing or soft-deleted task, promote it to root.
 * 3. Cycle detection: walk parent pointers across all live tasks. If a cycle is found,
 *    break it deterministically by promoting the task with the latest `updatedAt` (tie: greatest `id`) in the cycle to root.
 */
export function mergeTaskSets(local: Task[], remote: Task[]): MergeResult {
  const byId = new Map<string, Task>();
  let conflictsResolved = 0;

  const localMap = new Map(local.map((t) => [t.id, t]));
  const remoteMap = new Map(remote.map((t) => [t.id, t]));

  const allIds = new Set([...localMap.keys(), ...remoteMap.keys()]);

  for (const id of allIds) {
    const a = localMap.get(id);
    const b = remoteMap.get(id);
    if (a && !b) {
      byId.set(id, { ...a });
    } else if (!a && b) {
      byId.set(id, { ...b });
    } else if (a && b) {
      if (a.updatedAt > b.updatedAt) {
        byId.set(id, { ...a });
        if (JSON.stringify(a) !== JSON.stringify(b)) conflictsResolved += 1;
      } else if (b.updatedAt > a.updatedAt) {
        byId.set(id, { ...b });
        if (JSON.stringify(a) !== JSON.stringify(b)) conflictsResolved += 1;
      } else {
        // Same timestamp tie-breaker: preserve soft-delete tombstone if either is deleted
        if (a.deletedAt !== null && b.deletedAt === null) {
          byId.set(id, { ...a });
        } else if (b.deletedAt !== null && a.deletedAt === null) {
          byId.set(id, { ...b });
        } else {
          byId.set(id, { ...b });
        }
      }
    }
  }

  // Orphan guard for live tasks
  let orphansPromoted = 0;
  for (const task of byId.values()) {
    if (task.deletedAt !== null || task.parentId === null) continue;
    const parent = byId.get(task.parentId);
    if (!parent || parent.deletedAt !== null) {
      task.parentId = null;
      orphansPromoted += 1;
    }
  }

  // Cycle detection & deterministic resolution
  let cyclesBroken = 0;
  const resolved = new Set<string>();

  for (const startTask of byId.values()) {
    if (startTask.deletedAt !== null || resolved.has(startTask.id)) continue;

    // Walk up parent pointers looking for a cycle
    let guard = 0;
    while (guard < byId.size + 1) {
      guard += 1;
      const pathIndex = new Map<string, number>();
      const path: Task[] = [];
      let curr: Task | undefined = startTask;
      let cycleStartIdx = -1;

      while (curr && curr.deletedAt === null) {
        if (resolved.has(curr.id)) break;
        const existingIdx = pathIndex.get(curr.id);
        if (existingIdx !== undefined) {
          cycleStartIdx = existingIdx;
          break;
        }
        pathIndex.set(curr.id, path.length);
        path.push(curr);
        curr = curr.parentId !== null ? byId.get(curr.parentId) : undefined;
      }

      if (cycleStartIdx === -1) {
        for (const node of path) resolved.add(node.id);
        break;
      }

      // Cycle consists of path.slice(cycleStartIdx)
      const cycleNodes = path.slice(cycleStartIdx);
      // Pick the node with the newest updatedAt (tie-break: lexicographically highest id)
      let breaker = cycleNodes[0];
      for (let i = 1; i < cycleNodes.length; i++) {
        const candidate = cycleNodes[i];
        if (
          candidate.updatedAt > breaker.updatedAt ||
          (candidate.updatedAt === breaker.updatedAt && candidate.id > breaker.id)
        ) {
          breaker = candidate;
        }
      }

      breaker.parentId = null;
      breaker.updatedAt = Math.max(breaker.updatedAt, Date.now());
      cyclesBroken += 1;
      resolved.add(breaker.id);
    }
  }

  return {
    merged: Array.from(byId.values()),
    cyclesBroken,
    orphansPromoted,
    conflictsResolved,
  };
}

/**
 * Find archived tasks matching a partial title query for the "Reuse archived tasks" feature.
 * Ranks exact matches first, then prefix matches, then higher closedCount, then most recently closed.
 */
export function findArchivedTaskSuggestions(
  archivedTasks: Task[],
  query: string,
  limit: number = 6,
): Task[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];

  const matches = archivedTasks.filter(
    (t) => t.deletedAt === null && t.title.toLowerCase().includes(q),
  );

  matches.sort((a, b) => {
    const aTitle = a.title.toLowerCase();
    const bTitle = b.title.toLowerCase();

    const aExact = aTitle === q ? 0 : 1;
    const bExact = bTitle === q ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;

    const aPrefix = aTitle.startsWith(q) ? 0 : 1;
    const bPrefix = bTitle.startsWith(q) ? 0 : 1;
    if (aPrefix !== bPrefix) return aPrefix - bPrefix;

    const aClosed = a.closedCount ?? (a.archivedAt != null ? 1 : 0);
    const bClosed = b.closedCount ?? (b.archivedAt != null ? 1 : 0);
    if (aClosed !== bClosed) return bClosed - aClosed;

    const aTime = a.lastClosedAt ?? a.archivedAt ?? a.updatedAt;
    const bTime = b.lastClosedAt ?? b.archivedAt ?? b.updatedAt;
    if (aTime !== bTime) return bTime - aTime;

    return a.title.localeCompare(b.title);
  });

  return matches.slice(0, limit);
}

/**
 * Prune tombstones older than `maxAgeMs` (default 30 days) once safely synced.
 */
export function pruneOldTombstones(
  tasks: Task[],
  maxAgeMs: number = 30 * 24 * 60 * 60 * 1000,
  nowMs: number = Date.now(),
): Task[] {
  return tasks.filter((t) => {
    if (t.deletedAt === null) return true;
    return nowMs - t.deletedAt < maxAgeMs;
  });
}

/**
 * Reconcile a completed remote sync snapshot (`syncedTasks`) against the latest
 * local task list (`latestLocalTasks`) so tasks created, edited, archived, or deleted
 * while the sync network request was in flight are never overwritten.
 */
export function reconcileInFlightSync(
  latestLocalTasks: Task[],
  syncedTasks: Task[],
  nowMs: number = Date.now(),
): MergeResult {
  const merged = mergeTaskSets(latestLocalTasks, syncedTasks);
  return {
    merged: pruneOldTombstones(merged.merged, undefined, nowMs),
    cyclesBroken: merged.cyclesBroken,
    orphansPromoted: merged.orphansPromoted,
    conflictsResolved: merged.conflictsResolved,
  };
}

/**
 * Compute structural stats for the active (non-archived) live task graph.
 */
export function computeGraphMetrics(tasks: Task[]): {
  totalLive: number;
  completedOwn: number;
  overdue: number;
  maxDepth: number;
  rootCount: number;
} {
  const { activeTasks } = partitionTasksByArchive(tasks);
  const liveMap = buildLiveTaskMap(activeTasks);
  const childrenMap = buildChildrenMap(activeTasks);
  const states = computeAllVisualStates(activeTasks);

  let completedOwn = 0;
  let overdue = 0;
  for (const t of liveMap.values()) {
    if (t.completed) completedOwn += 1;
    if (states.get(t.id) === 'overdue') overdue += 1;
  }

  let maxDepth = 0;
  const stack: { parentId: string | null; depth: number }[] = [{ parentId: null, depth: 1 }];
  const visited = new Set<string>();

  while (stack.length > 0) {
    const { parentId, depth } = stack.pop()!;
    const kids = childrenMap.get(parentId) ?? [];
    for (const k of kids) {
      if (visited.has(k.id)) continue;
      visited.add(k.id);
      if (depth > maxDepth) maxDepth = depth;
      stack.push({ parentId: k.id, depth: depth + 1 });
    }
  }

  return {
    totalLive: liveMap.size,
    completedOwn,
    overdue,
    maxDepth,
    rootCount: (childrenMap.get(null) ?? []).length,
  };
}
