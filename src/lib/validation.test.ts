import { describe, expect, it } from 'vitest';
import { computeGraphMetrics, getValidParentOptions } from './tree';
import { MAX_SNAPSHOT_BYTES, parseAndValidateSnapshotJson, validateSnapshotObject } from './validation';
import type { Task } from '../types/task';

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    parentId: null,
    title: 'Sample task',
    completed: false,
    priority: 'medium',
    dueDate: null,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
    ...overrides,
  };
}

describe('validation', () => {
  it('accepts a valid snapshot and strips unknown keys', () => {
    const raw = {
      version: 1,
      exportedAt: 1234,
      tasks: [{ ...makeTask(), extraEvilField: 'should-be-stripped' }],
    };
    const res = validateSnapshotObject(raw);
    expect(res.snapshot.tasks).toHaveLength(1);
    expect('extraEvilField' in res.snapshot.tasks[0]).toBe(false);
  });

  it('rejects malformed JSON and oversized payloads', () => {
    expect(() => parseAndValidateSnapshotJson('{not json')).toThrow(/parse JSON/i);
    expect(() => parseAndValidateSnapshotJson('x'.repeat(MAX_SNAPSHOT_BYTES + 1))).toThrow(
      /too large/i,
    );
  });

  it('rejects invalid task fields', () => {
    expect(() => validateSnapshotObject({ tasks: [{ ...makeTask(), id: '' }] })).toThrow(/id/i);
    expect(() =>
      validateSnapshotObject({ tasks: [{ ...makeTask(), title: 123 as unknown as string }] }),
    ).toThrow(/title/i);
    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), priority: 'urgent' as unknown as Task['priority'] }],
      }),
    ).toThrow(/priority/i);
    expect(() =>
      validateSnapshotObject({ tasks: [{ ...makeTask(), completed: 'yes' as unknown as boolean }] }),
    ).toThrow(/completed/i);
  });

  it('repairs cycles and orphaned parentId links', () => {
    const res = validateSnapshotObject({
      tasks: [
        makeTask({ id: 'a', parentId: 'b', updatedAt: 100 }),
        makeTask({ id: 'b', parentId: 'a', updatedAt: 200 }),
        makeTask({ id: 'orphan', parentId: 'missing', updatedAt: 150 }),
      ],
    });
    expect(res.cyclesBroken).toBe(1);
    expect(res.orphansPromoted).toBe(1);
    const orphan = res.snapshot.tasks.find((t) => t.id === 'orphan');
    expect(orphan?.parentId).toBeNull();
  });

  it('handles deep linear chains iteratively without stack overflow', () => {
    const depth = 5000;
    const tasks: Task[] = [];
    for (let i = 0; i < depth; i += 1) {
      tasks.push(
        makeTask({
          id: `n-${i}`,
          parentId: i === 0 ? null : `n-${i - 1}`,
          title: `Node ${i}`,
          createdAt: i,
          updatedAt: i,
        }),
      );
    }
    const metrics = computeGraphMetrics(tasks);
    expect(metrics.maxDepth).toBe(depth);
    const options = getValidParentOptions(null, tasks);
    expect(options).toHaveLength(depth);
  });

  it('preserves completedAt and archivedAt and defaults omitted values to null', () => {
    const res = validateSnapshotObject({
      tasks: [
        makeTask({ id: 'legacy' }),
        makeTask({ id: 'archived', completed: true, completedAt: 2000, archivedAt: 2500 }),
      ],
    });
    const legacy = res.snapshot.tasks.find((t) => t.id === 'legacy')!;
    const archived = res.snapshot.tasks.find((t) => t.id === 'archived')!;
    expect(legacy.completedAt).toBeNull();
    expect(legacy.archivedAt).toBeNull();
    expect(archived.completedAt).toBe(2000);
    expect(archived.archivedAt).toBe(2500);

    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), archivedAt: 'yesterday' as unknown as number }],
      }),
    ).toThrow(/archivedAt/i);
  });

  it('preserves listId and listName metadata on snapshots and tasks', () => {
    const res = validateSnapshotObject({
      version: 1,
      listId: 'work-123',
      listName: 'Work Sprint',
      exportedAt: 5000,
      tasks: [makeTask({ id: 't1', listId: 'work-123' })],
    });
    expect(res.snapshot.listId).toBe('work-123');
    expect(res.snapshot.listName).toBe('Work Sprint');
    expect(res.snapshot.tasks[0].listId).toBe('work-123');
  });

  it('validates and normalizes assigneeEmail on tasks', () => {
    const res = validateSnapshotObject({
      tasks: [makeTask({ id: 't1', assigneeEmail: '  Alice@Example.com  ' })],
    });
    expect(res.snapshot.tasks[0].assigneeEmail).toBe('alice@example.com');

    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), assigneeEmail: 42 as unknown as string }],
      }),
    ).toThrow(/assigneeEmail/i);
  });

  it('validates and preserves openCount, closedCount, and lastClosedAt on tasks', () => {
    const res = validateSnapshotObject({
      tasks: [
        makeTask({
          id: 'reused',
          openCount: 3,
          closedCount: 2,
          lastClosedAt: 1700000000000,
        }),
      ],
    });
    const reused = res.snapshot.tasks[0];
    expect(reused.openCount).toBe(3);
    expect(reused.closedCount).toBe(2);
    expect(reused.lastClosedAt).toBe(1700000000000);

    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), openCount: -1 }],
      }),
    ).toThrow(/openCount/i);

    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), closedCount: 1.5 }],
      }),
    ).toThrow(/closedCount/i);

    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), lastClosedAt: 'yesterday' as unknown as number }],
      }),
    ).toThrow(/lastClosedAt/i);
  });

  it('validates and preserves per-list listSettings on snapshots', () => {
    const res = validateSnapshotObject({
      version: 1,
      listId: 'groceries',
      listName: 'Groceries',
      listSettings: {
        autoArchiveCompletedRoots: true,
        autoArchiveCompletedSubtasks: true,
        reuseArchivedTasks: true,
      },
      tasks: [makeTask({ id: 't1', listId: 'groceries' })],
    });
    expect(res.snapshot.listSettings).toEqual({
      autoArchiveCompletedRoots: true,
      autoArchiveCompletedSubtasks: true,
      reuseArchivedTasks: true,
    });

    expect(() =>
      validateSnapshotObject({
        listSettings: { reuseArchivedTasks: 'yes' },
        tasks: [],
      }),
    ).toThrow(/listSettings/i);
  });

  it('validates and preserves manual sortOrder on tasks', () => {
    const res = validateSnapshotObject({
      tasks: [makeTask({ id: 't1', sortOrder: -1000 })],
    });
    expect(res.snapshot.tasks[0].sortOrder).toBe(-1000);

    expect(() =>
      validateSnapshotObject({
        tasks: [{ ...makeTask(), sortOrder: 'first' as unknown as number }],
      }),
    ).toThrow(/sortOrder/i);
  });
});
