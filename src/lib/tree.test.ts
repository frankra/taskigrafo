import { describe, expect, it } from 'vitest';
import type { Task } from '../types/task';
import {
  buildChildrenMap,
  buildLiveTaskMap,
  compareTasks,
  computeAllVisualStates,
  findArchivedTaskSuggestions,
  getDerivedVisualState,
  getValidParentOptions,
  getVisibleTaskIdsForSearch,
  isTaskArchived,
  mergeTaskSets,
  partitionTasksByArchive,
  pruneOldTombstones,
  reconcileInFlightSync,
  wouldCreateCycle,
} from './tree';

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    parentId: null,
    title: overrides.id,
    completed: false,
    priority: 'none',
    dueDate: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

describe('compareTasks (priority sorting & tie-breaking)', () => {
  it('sorts high > medium > low > none', () => {
    const tasks = [
      makeTask({ id: 'n', priority: 'none' }),
      makeTask({ id: 'l', priority: 'low' }),
      makeTask({ id: 'h', priority: 'high' }),
      makeTask({ id: 'm', priority: 'medium' }),
    ];
    expect(tasks.sort(compareTasks).map((t) => t.id)).toEqual(['h', 'm', 'l', 'n']);
  });

  it('breaks priority ties by earliest dueDate, undated last', () => {
    const tasks = [
      makeTask({ id: 'undated', priority: 'high', dueDate: null }),
      makeTask({ id: 'late', priority: 'high', dueDate: '2026-12-31' }),
      makeTask({ id: 'early', priority: 'high', dueDate: '2026-12-20' }),
    ];
    expect(tasks.sort(compareTasks).map((t) => t.id)).toEqual(['early', 'late', 'undated']);
  });

  it('breaks priority and dueDate ties by manual sortOrder, then createdAt ascending', () => {
    const tasks = [
      makeTask({ id: 'b', priority: 'medium', dueDate: '2026-12-25', createdAt: 200 }),
      makeTask({ id: 'a', priority: 'medium', dueDate: '2026-12-25', createdAt: 100 }),
      makeTask({
        id: 'manual-top',
        priority: 'medium',
        dueDate: '2026-12-25',
        createdAt: 500,
        sortOrder: 50,
      }),
    ];
    expect(tasks.sort(compareTasks).map((t) => t.id)).toEqual(['manual-top', 'a', 'b']);
  });
});

describe('derived visual state precedence', () => {
  const now = new Date('2026-12-29T12:00:00Z');

  it('applies completed > parent-completed > overdue > active', () => {
    const tasks = [
      makeTask({ id: 'parent', completed: true, dueDate: '2026-12-01' }),
      makeTask({ id: 'child-done', parentId: 'parent', completed: true }),
      makeTask({
        id: 'child-undone-overdue',
        parentId: 'parent',
        completed: false,
        dueDate: '2026-12-01',
      }),
      makeTask({ id: 'grandchild', parentId: 'child-undone-overdue', completed: false }),
      makeTask({ id: 'active-overdue', completed: false, dueDate: '2026-12-20' }),
      makeTask({ id: 'active-future', completed: false, dueDate: '2027-01-05' }),
      makeTask({ id: 'active-today', completed: false, dueDate: '2026-12-29' }),
    ];
    const states = computeAllVisualStates(tasks, now);
    expect(states.get('parent')).toBe('completed');
    expect(states.get('child-done')).toBe('completed');
    expect(states.get('child-undone-overdue')).toBe('parent-completed');
    expect(states.get('grandchild')).toBe('parent-completed');
    expect(states.get('active-overdue')).toBe('overdue');
    expect(states.get('active-future')).toBe('active');
    expect(states.get('active-today')).toBe('active');
  });

  it('restores exact pre-existing subtask states when parent is unchecked', () => {
    const parent = makeTask({ id: 'p', completed: false });
    const doneChild = makeTask({ id: 'c1', parentId: 'p', completed: true });
    const overdueChild = makeTask({
      id: 'c2',
      parentId: 'p',
      completed: false,
      dueDate: '2026-12-01',
    });
    const map = buildLiveTaskMap([parent, doneChild, overdueChild]);
    expect(getDerivedVisualState(doneChild, map, now)).toBe('completed');
    expect(getDerivedVisualState(overdueChild, map, now)).toBe('overdue');
  });
});

describe('tree invariants & cycle prevention', () => {
  it('detects direct and indirect cycles in wouldCreateCycle', () => {
    const tasks = [
      makeTask({ id: 'a', parentId: null }),
      makeTask({ id: 'b', parentId: 'a' }),
      makeTask({ id: 'c', parentId: 'b' }),
    ];
    const map = buildLiveTaskMap(tasks);
    expect(wouldCreateCycle('a', 'a', map)).toBe(true);
    expect(wouldCreateCycle('a', 'c', map)).toBe(true);
    expect(wouldCreateCycle('c', 'a', map)).toBe(false);
    expect(wouldCreateCycle('c', null, map)).toBe(false);
  });

  it('excludes self and descendants from valid parent options', () => {
    const tasks = [
      makeTask({ id: 'root1', parentId: null }),
      makeTask({ id: 'child1', parentId: 'root1' }),
      makeTask({ id: 'root2', parentId: null }),
    ];
    const opts = getValidParentOptions('root1', tasks).map((o) => o.task.id);
    expect(opts).toEqual(['root2']);
  });

  it('keeps ancestors visible when filtering by search query', () => {
    const tasks = [
      makeTask({ id: 'root', title: 'Launch App' }),
      makeTask({ id: 'mid', parentId: 'root', title: 'Testing' }),
      makeTask({ id: 'leaf', parentId: 'mid', title: 'Verify offline mode' }),
      makeTask({ id: 'other', title: 'Groceries' }),
    ];
    const visible = getVisibleTaskIdsForSearch(tasks, 'offline');
    expect(visible).not.toBeNull();
    expect(Array.from(visible!).sort()).toEqual(['leaf', 'mid', 'root']);
  });

  it('sorts children consistently inside buildChildrenMap', () => {
    const tasks = [
      makeTask({ id: 'root', parentId: null }),
      makeTask({ id: 'c-low', parentId: 'root', priority: 'low' }),
      makeTask({ id: 'c-high', parentId: 'root', priority: 'high' }),
    ];
    const map = buildChildrenMap(tasks);
    expect(map.get('root')!.map((t) => t.id)).toEqual(['c-high', 'c-low']);
  });
});

describe('mergeTaskSets (offline LWW merge + cycle & orphan guards)', () => {
  it('merges tasks by latest updatedAt and preserves tombstones', () => {
    const local = [
      makeTask({ id: 'a', title: 'Old local', updatedAt: 100 }),
      makeTask({ id: 'b', title: 'Deleted locally', updatedAt: 300, deletedAt: 300 }),
    ];
    const remote = [
      makeTask({ id: 'a', title: 'New remote', updatedAt: 200 }),
      makeTask({ id: 'b', title: 'Edited before delete', updatedAt: 200, deletedAt: null }),
      makeTask({ id: 'c', title: 'Remote only', updatedAt: 150 }),
    ];

    const res = mergeTaskSets(local, remote);
    const byId = new Map(res.merged.map((t) => [t.id, t]));
    expect(byId.get('a')!.title).toBe('New remote');
    expect(byId.get('b')!.deletedAt).toBe(300);
    expect(byId.get('c')!.title).toBe('Remote only');
    expect(res.cyclesBroken).toBe(0);
  });

  it('breaks concurrent offline cycles deterministically by promoting the newer node to root', () => {
    // Device A moved Task 1 under Task 2 at t=200
    // Device B moved Task 2 under Task 1 at t=300
    const local = [
      makeTask({ id: '1', parentId: '2', updatedAt: 200 }),
      makeTask({ id: '2', parentId: null, updatedAt: 100 }),
    ];
    const remote = [
      makeTask({ id: '1', parentId: null, updatedAt: 100 }),
      makeTask({ id: '2', parentId: '1', updatedAt: 300 }),
    ];

    const res = mergeTaskSets(local, remote);
    const byId = new Map(res.merged.map((t) => [t.id, t]));
    expect(res.cyclesBroken).toBe(1);
    expect(byId.get('2')!.parentId).toBeNull();
    expect(byId.get('1')!.parentId).toBe('2');
  });

  it('promotes orphaned live tasks when their parent is soft-deleted', () => {
    const local = [makeTask({ id: 'p', deletedAt: 500, updatedAt: 500 })];
    const remote = [
      makeTask({ id: 'p', deletedAt: null, updatedAt: 100 }),
      makeTask({ id: 'child', parentId: 'p', updatedAt: 200 }),
    ];

    const res = mergeTaskSets(local, remote);
    const byId = new Map(res.merged.map((t) => [t.id, t]));
    expect(res.orphansPromoted).toBe(1);
    expect(byId.get('child')!.parentId).toBeNull();
  });

  it('prunes only tombstones older than maxAgeMs', () => {
    const now = 100_000;
    const tasks = [
      makeTask({ id: 'live', deletedAt: null }),
      makeTask({ id: 'old-archived', deletedAt: null, archivedAt: now - 50_000 }),
      makeTask({ id: 'recent-del', deletedAt: now - 1000 }),
      makeTask({ id: 'old-del', deletedAt: now - 50_000 }),
    ];
    expect(pruneOldTombstones(tasks, 10_000, now).map((t) => t.id)).toEqual([
      'live',
      'old-archived',
      'recent-del',
    ]);
  });
});

describe('archiving (implicit subtree archiving, parent picker, merge normalization)', () => {
  it('treats descendants of an archived root as implicitly archived', () => {
    const tasks = [
      makeTask({ id: 'arch-root', completed: true, archivedAt: 5000 }),
      makeTask({ id: 'arch-child', parentId: 'arch-root', completed: false }),
      makeTask({ id: 'arch-grandchild', parentId: 'arch-child', completed: true }),
      makeTask({ id: 'active-root', completed: false }),
      makeTask({ id: 'active-child', parentId: 'active-root', completed: true }),
      makeTask({ id: 'deleted-root', deletedAt: 4000 }),
    ];
    const map = buildLiveTaskMap(tasks);
    expect(isTaskArchived('arch-root', map)).toBe(true);
    expect(isTaskArchived('arch-child', map)).toBe(true);
    expect(isTaskArchived('arch-grandchild', map)).toBe(true);
    expect(isTaskArchived('active-root', map)).toBe(false);
    expect(isTaskArchived('active-child', map)).toBe(false);

    const { activeTasks, archivedTasks } = partitionTasksByArchive(tasks);
    expect(activeTasks.map((t) => t.id).sort()).toEqual(['active-child', 'active-root']);
    expect(archivedTasks.map((t) => t.id).sort()).toEqual([
      'arch-child',
      'arch-grandchild',
      'arch-root',
    ]);
  });

  it('excludes archived roots and their descendants from valid parent options', () => {
    const tasks = [
      makeTask({ id: 'active-root' }),
      makeTask({ id: 'arch-root', completed: true, archivedAt: 5000 }),
      makeTask({ id: 'arch-child', parentId: 'arch-root' }),
    ];
    const opts = getValidParentOptions(null, tasks).map((o) => o.task.id);
    expect(opts).toEqual(['active-root']);
  });

  it('preserves archivedAt on subtasks after merge and partitions them under archivedTasks', () => {
    const local = [
      makeTask({ id: 'p', parentId: null, updatedAt: 100 }),
      makeTask({ id: 'x', parentId: 'p', completed: true, archivedAt: 500, updatedAt: 600 }),
      makeTask({ id: 'y', parentId: 'x', completed: false, updatedAt: 600 }),
    ];
    const res = mergeTaskSets(local, []);
    const x = res.merged.find((t) => t.id === 'x')!;
    expect(x.parentId).toBe('p');
    expect(x.archivedAt).toBe(500);

    const { activeTasks, archivedTasks } = partitionTasksByArchive(res.merged);
    expect(activeTasks.map((t) => t.id)).toEqual(['p']);
    expect(archivedTasks.map((t) => t.id).sort()).toEqual(['x', 'y']);
  });
});

describe('findArchivedTaskSuggestions (reuse archived tasks)', () => {
  it('ranks exact matches, then prefix matches, then higher closedCount, then most recent', () => {
    const archived = [
      makeTask({ id: 'sub', title: 'Buy almond milk', archivedAt: 9000, closedCount: 5 }),
      makeTask({ id: 'prefix-low', title: 'Milkshake mix', archivedAt: 5000, closedCount: 1 }),
      makeTask({ id: 'prefix-high', title: 'Milk', archivedAt: 2000, closedCount: 2 }),
      makeTask({ id: 'prefix-more', title: 'Milk bread', archivedAt: 4000, closedCount: 4 }),
      makeTask({ id: 'deleted', title: 'Milk', archivedAt: 9999, deletedAt: 9999 }),
      makeTask({ id: 'unrelated', title: 'Eggs', archivedAt: 9999 }),
    ];

    expect(findArchivedTaskSuggestions(archived, '  ')).toEqual([]);
    expect(findArchivedTaskSuggestions(archived, 'milk').map((t) => t.id)).toEqual([
      'prefix-high',
      'prefix-more',
      'prefix-low',
      'sub',
    ]);
    expect(findArchivedTaskSuggestions(archived, 'milk', 2).map((t) => t.id)).toEqual([
      'prefix-high',
      'prefix-more',
    ]);
  });
});

describe('reconcileInFlightSync (concurrent edits during Google Drive sync)', () => {
  it('preserves a brand-new task created while sync was in flight alongside remote additions', () => {
    const base = makeTask({ id: 'base', title: 'Initial', updatedAt: 1000 });
    const createdMidSync = makeTask({ id: 'local-new', title: 'Added during sync', updatedAt: 5000 });
    const remoteAdded = makeTask({ id: 'remote-new', title: 'From phone', updatedAt: 3000 });

    // Sync ran against [base] and returned [base, remoteAdded]; meanwhile user created [createdMidSync]
    const res = reconcileInFlightSync([base, createdMidSync], [base, remoteAdded], 6000);
    const ids = res.merged.map((t) => t.id).sort();
    expect(ids).toEqual(['base', 'local-new', 'remote-new']);
  });

  it('preserves a local edit made while sync was in flight over the stale synced snapshot', () => {
    const staleSynced = makeTask({ id: 't1', title: 'Old title', updatedAt: 1000 });
    const editedMidSync = makeTask({ id: 't1', title: 'Edited mid-sync', updatedAt: 5000 });

    const res = reconcileInFlightSync([editedMidSync], [staleSynced], 6000);
    expect(res.merged).toHaveLength(1);
    expect(res.merged[0].title).toBe('Edited mid-sync');
    expect(res.merged[0].updatedAt).toBe(5000);
  });

  it('preserves a local soft-delete made while sync was in flight', () => {
    const staleSynced = makeTask({ id: 't1', title: 'Still alive in stale sync', updatedAt: 1000 });
    const deletedMidSync = makeTask({
      id: 't1',
      title: '',
      deletedAt: 5000,
      updatedAt: 5000,
    });

    const res = reconcileInFlightSync([deletedMidSync], [staleSynced], 6000);
    expect(res.merged).toHaveLength(1);
    expect(res.merged[0].deletedAt).toBe(5000);
  });

  it('promotes a subtask created mid-sync if its parent was deleted remotely during the same sync', () => {
    const parentLocalBeforeSync = makeTask({ id: 'p', title: 'Parent', updatedAt: 1000 });
    const childCreatedMidSync = makeTask({
      id: 'c',
      parentId: 'p',
      title: 'Child added mid-sync',
      updatedAt: 5000,
    });
    const parentDeletedRemotely = makeTask({
      id: 'p',
      title: '',
      deletedAt: 3000,
      updatedAt: 3000,
    });

    const res = reconcileInFlightSync(
      [parentLocalBeforeSync, childCreatedMidSync],
      [parentDeletedRemotely],
      6000,
    );
    const byId = new Map(res.merged.map((t) => [t.id, t]));
    expect(byId.get('p')?.deletedAt).toBe(3000);
    expect(byId.get('c')?.deletedAt).toBeNull();
    expect(byId.get('c')?.parentId).toBeNull();
    expect(res.orphansPromoted).toBe(1);
  });

  it('breaks cycles introduced when a mid-sync local reparent conflicts with a remote reparent', () => {
    // Mid-sync user moved A under B (t=5000); meanwhile remote moved B under A (t=3000)
    const latestLocal = [
      makeTask({ id: 'a', parentId: 'b', updatedAt: 5000 }),
      makeTask({ id: 'b', parentId: null, updatedAt: 1000 }),
    ];
    const syncedRemote = [
      makeTask({ id: 'a', parentId: null, updatedAt: 1000 }),
      makeTask({ id: 'b', parentId: 'a', updatedAt: 3000 }),
    ];

    const res = reconcileInFlightSync(latestLocal, syncedRemote, 6000);
    const byId = new Map(res.merged.map((t) => [t.id, t]));
    expect(res.cyclesBroken).toBe(1);
    expect(byId.get('a')?.parentId).toBeNull();
    expect(byId.get('b')?.parentId).toBe('a');
  });
});
