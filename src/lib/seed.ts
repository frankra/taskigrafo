import { generateId, getLocalTodayISO } from './tree';
import type { Task } from '../types/task';

/**
 * Generates a tasteful starter task tree so first-time users immediately see
 * the graph layout, priority sorting, completed green strikethrough,
 * implicitly-closed amber strikethrough, and overdue red states in action.
 */
export function createSampleTasks(): Task[] {
  const now = Date.now();
  const today = new Date();

  const offsetDate = (days: number): string => {
    const d = new Date(today);
    d.setDate(d.getDate() + days);
    return getLocalTodayISO(d);
  };

  const rootLaunchId = generateId();
  const subDesignId = generateId();
  const rootDocsId = generateId();

  return [
    {
      id: rootLaunchId,
      parentId: null,
      title: 'Launch Taskigrafo v1',
      notes: 'Portfolio-ready offline-first hierarchical todo app.',
      completed: false,
      priority: 'high',
      dueDate: offsetDate(3),
      createdAt: now - 100000,
      updatedAt: now - 100000,
      deletedAt: null,
    },
    {
      id: subDesignId,
      parentId: rootLaunchId,
      title: 'Design graph & list views',
      notes: 'Keep both views synced through one deterministic comparator.',
      completed: true,
      priority: 'high',
      dueDate: offsetDate(-2),
      createdAt: now - 95000,
      updatedAt: now - 40000,
      deletedAt: null,
    },
    {
      id: generateId(),
      parentId: subDesignId,
      title: 'Tune node visual hierarchy',
      notes: 'Unchecked child under a completed parent renders amber strikethrough.',
      completed: false,
      priority: 'medium',
      dueDate: offsetDate(-1),
      createdAt: now - 90000,
      updatedAt: now - 90000,
      deletedAt: null,
    },
    {
      id: generateId(),
      parentId: subDesignId,
      title: 'Test pinch & wheel zoom',
      notes: 'Already completed child stays green.',
      completed: true,
      priority: 'low',
      dueDate: null,
      createdAt: now - 85000,
      updatedAt: now - 50000,
      deletedAt: null,
    },
    {
      id: generateId(),
      parentId: rootLaunchId,
      title: 'Configure Google Drive OAuth',
      notes: 'Use non-sensitive drive.appdata scope with ETag / If-Match checks.',
      completed: false,
      priority: 'high',
      dueDate: offsetDate(-1), // Overdue example
      createdAt: now - 80000,
      updatedAt: now - 80000,
      deletedAt: null,
    },
    {
      id: generateId(),
      parentId: rootLaunchId,
      title: 'Verify offline PWA caching',
      notes: 'Install to home screen and toggle airplane mode.',
      completed: false,
      priority: 'medium',
      dueDate: offsetDate(2),
      createdAt: now - 75000,
      updatedAt: now - 75000,
      deletedAt: null,
    },
    {
      id: rootDocsId,
      parentId: null,
      title: 'Write README & architecture notes',
      notes: 'Highlight LWW merge, cycle prevention, and zero-cost hosting.',
      completed: false,
      priority: 'medium',
      dueDate: offsetDate(7),
      createdAt: now - 70000,
      updatedAt: now - 70000,
      deletedAt: null,
    },
    {
      id: generateId(),
      parentId: rootDocsId,
      title: 'Record short demo GIF',
      completed: false,
      priority: 'low',
      dueDate: null,
      createdAt: now - 65000,
      updatedAt: now - 65000,
      deletedAt: null,
    },
  ];
}
