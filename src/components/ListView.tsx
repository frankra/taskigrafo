import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Command,
  CornerDownRight,
  Edit3,
  GripVertical,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  findArchivedTaskSuggestions,
  formatDueDate,
  getDescendantIds,
  getSubtreeStats,
  PRIORITY_LABELS,
  wouldCreateCycle,
} from '../lib/tree';
import type { ListCollaborator, Priority, Task, VisualState } from '../types/task';
import { ArchivedTaskSuggestions } from './ArchivedTaskSuggestions';

interface ListViewProps {
  liveMap: Map<string, Task>;
  childrenMap: Map<string | null, Task[]>;
  archivedTasks: Task[];
  archivedChildrenMap: Map<string | null, Task[]>;
  visualStates: Map<string, VisualState>;
  collapsedIds: Set<string>;
  visibleTaskIds: Set<string> | null;
  visibleArchivedTaskIds: Set<string> | null;
  reuseArchivedTasks: boolean;
  focusQuickAddSignal?: number;
  collaborators?: ListCollaborator[];
  readOnly?: boolean;
  onToggleComplete: (taskId: string) => void;
  onArchiveTask: (taskId: string) => void;
  onUnarchiveTask: (taskId: string) => void;
  onReuseArchivedTask: (taskId: string, parentId: string | null) => Promise<Task | null | void>;
  onToggleCollapse: (taskId: string) => void;
  onReparentTask: (taskId: string, newParentId: string | null) => Promise<void>;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onQuickCreate: (title: string, parentId: string | null) => Promise<Task | null | void>;
  onEditTask: (task: Task) => void;
  onRequestDelete: (task: Task) => void;
}

interface FlatRow {
  task: Task;
  depth: number;
  hasChildren: boolean;
  isCollapsed: boolean;
  totalDescendantCount: number;
  completedDescendantCount: number;
}

interface RowSnapshot {
  id: string;
  midY: number;
}

interface DragState {
  taskId: string;
  taskTitle: string;
  startX: number;
  /** Index inside `rows` where the ghost placeholder slot opens (0..rows.length) */
  dropIndex: number;
  /** Computed target parent based on horizontal drag offset */
  targetParentId: string | null;
  /** Visual indentation depth of the ghost placeholder */
  targetDepth: number;
  /** Human-readable target hint shown inside the ghost slot */
  targetLabel: string;
}

const INDENT_STEP = 24;

const PRIORITY_BADGE: Record<Priority, string> = {
  high: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  medium:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  low: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  none: 'hidden',
};

const TITLE_STYLE: Record<VisualState, string> = {
  completed: 'text-emerald-700 line-through decoration-emerald-500/80 dark:text-emerald-400',
  'parent-completed': 'text-amber-700 line-through decoration-amber-500/80 dark:text-amber-400',
  overdue: 'text-rose-700 font-semibold dark:text-rose-400',
  active: 'text-slate-900 dark:text-slate-100',
};

const ROW_ACCENT_BORDER: Record<VisualState, string> = {
  completed: 'border-l-emerald-500',
  'parent-completed': 'border-l-amber-400',
  overdue: 'border-l-rose-500',
  active: 'border-l-transparent',
};

export function ListView({
  liveMap,
  childrenMap,
  archivedTasks,
  archivedChildrenMap,
  visualStates,
  collapsedIds,
  visibleTaskIds,
  visibleArchivedTaskIds,
  reuseArchivedTasks,
  focusQuickAddSignal = 0,
  collaborators = [],
  readOnly = false,
  onToggleComplete,
  onArchiveTask,
  onUnarchiveTask,
  onReuseArchivedTask,
  onToggleCollapse,
  onReparentTask,
  onExpandAll,
  onCollapseAll,
  onQuickCreate,
  onEditTask,
  onRequestDelete,
}: ListViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickSuggestionsDismissed, setQuickSuggestionsDismissed] = useState(false);
  const [quickHighlightedIdx, setQuickHighlightedIdx] = useState(-1);
  const [inlineSubtaskParentId, setInlineSubtaskParentId] = useState<string | null>(null);
  const [inlineSubtaskTitle, setInlineSubtaskTitle] = useState('');
  const [inlineSuggestionsDismissed, setInlineSuggestionsDismissed] = useState(false);
  const [inlineHighlightedIdx, setInlineHighlightedIdx] = useState(-1);
  const quickInputRef = useRef<HTMLInputElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusIdRef = useRef<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [expandedArchivedIds, setExpandedArchivedIds] = useState<Set<string>>(() => new Set());
  const collaboratorByEmail = useMemo(() => {
    const map = new Map<string, ListCollaborator>();
    for (const c of collaborators) map.set(c.email.toLowerCase(), c);
    return map;
  }, [collaborators]);

  /**
   * Session-only sibling order overrides created by drag-and-drop.
   * Cleared automatically when switching to Graph view and back to List view,
   * which re-sorts everything strictly by priority, due date, and createdAt.
   */
  const [manualSiblingOrder, setManualSiblingOrder] = useState<Record<string, string[]>>({});
  const [drag, setDrag] = useState<DragState | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const dragRef = useRef<DragState | null>(null);
  const excludedDuringDragRef = useRef<Set<string>>(new Set());
  const rowSnapshotsRef = useRef<RowSnapshot[]>([]);

  useEffect(() => {
    if (inlineSubtaskParentId !== null) {
      window.setTimeout(() => inlineInputRef.current?.focus(), 10);
    }
  }, [inlineSubtaskParentId]);

  useEffect(() => {
    if (focusQuickAddSignal > 0 && !readOnly) {
      quickInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      quickInputRef.current?.focus();
    }
  }, [focusQuickAddSignal, readOnly]);

  const rows = useMemo<FlatRow[]>(() => {
    const out: FlatRow[] = [];
    const visited = new Set<string>();
    const isVisible = (taskId: string) => visibleTaskIds === null || visibleTaskIds.has(taskId);

    function getOrderedChildren(parentId: string | null): Task[] {
      const base = childrenMap.get(parentId) ?? [];
      const key = parentId ?? '__root__';
      const customOrder = manualSiblingOrder[key];
      if (!customOrder || customOrder.length === 0) return base;

      const orderIdx = new Map(customOrder.map((id, idx) => [id, idx]));
      return [...base].sort((a, b) => {
        const ia = orderIdx.get(a.id);
        const ib = orderIdx.get(b.id);
        if (ia !== undefined && ib !== undefined) return ia - ib;
        if (ia !== undefined) return -1;
        if (ib !== undefined) return 1;
        return 0;
      });
    }

    const roots = getOrderedChildren(null);
    const stack: { task: Task; depth: number }[] = [];
    for (let i = roots.length - 1; i >= 0; i -= 1) {
      stack.push({ task: roots[i], depth: 0 });
    }

    while (stack.length > 0) {
      const { task, depth } = stack.pop()!;
      if (visited.has(task.id) || !isVisible(task.id)) continue;
      visited.add(task.id);

      const kids = getOrderedChildren(task.id);
      const isCollapsed = collapsedIds.has(task.id) && visibleTaskIds === null;
      const stats = getSubtreeStats(task.id, childrenMap);

      out.push({
        task,
        depth,
        hasChildren: kids.length > 0,
        isCollapsed,
        totalDescendantCount: stats.totalCount,
        completedDescendantCount: stats.completedCount,
      });

      if (!isCollapsed) {
        for (let i = kids.length - 1; i >= 0; i -= 1) {
          stack.push({ task: kids[i], depth: depth + 1 });
        }
      }
    }

    return out;
  }, [childrenMap, collapsedIds, manualSiblingOrder, visibleTaskIds]);

  const archivedRoots = useMemo(() => {
    const roots = [...(archivedChildrenMap.get(null) ?? [])];
    roots.sort((a, b) => (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt));
    return roots;
  }, [archivedChildrenMap]);

  const archivedMatchCount = useMemo(() => {
    if (visibleArchivedTaskIds === null) return 0;
    return archivedRoots.filter((r) => visibleArchivedTaskIds.has(r.id)).length;
  }, [archivedRoots, visibleArchivedTaskIds]);

  const archivedRows = useMemo<FlatRow[]>(() => {
    if (!archiveOpen) return [];
    const out: FlatRow[] = [];
    const visited = new Set<string>();
    const isVisible = (taskId: string) =>
      visibleArchivedTaskIds === null || visibleArchivedTaskIds.has(taskId);

    const stack: { task: Task; depth: number }[] = [];
    for (let i = archivedRoots.length - 1; i >= 0; i -= 1) {
      stack.push({ task: archivedRoots[i], depth: 0 });
    }

    while (stack.length > 0) {
      const { task, depth } = stack.pop()!;
      if (visited.has(task.id) || !isVisible(task.id)) continue;
      visited.add(task.id);

      const kids = archivedChildrenMap.get(task.id) ?? [];
      const isExpanded = visibleArchivedTaskIds !== null || expandedArchivedIds.has(task.id);
      const stats = getSubtreeStats(task.id, archivedChildrenMap);

      out.push({
        task,
        depth,
        hasChildren: kids.length > 0,
        isCollapsed: !isExpanded,
        totalDescendantCount: stats.totalCount,
        completedDescendantCount: stats.completedCount,
      });

      if (isExpanded) {
        for (let i = kids.length - 1; i >= 0; i -= 1) {
          stack.push({ task: kids[i], depth: depth + 1 });
        }
      }
    }

    return out;
  }, [archiveOpen, archivedChildrenMap, archivedRoots, expandedArchivedIds, visibleArchivedTaskIds]);

  const toggleArchivedExpand = (taskId: string) => {
    setExpandedArchivedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const focusRow = (taskId: string) => {
    setSelectedId(taskId);
    const el = rowRefs.current.get(taskId);
    if (el) {
      el.focus();
      el.scrollIntoView({ block: 'nearest' });
    }
  };

  // Focus newly created or restored task once its row is rendered in the DOM
  useEffect(() => {
    const pendingId = pendingFocusIdRef.current;
    if (!pendingId) return;
    const el = rowRefs.current.get(pendingId);
    if (el) {
      pendingFocusIdRef.current = null;
      setSelectedId(pendingId);
      el.focus();
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [rows]);

  // If no task row is focused, ArrowDown / ArrowUp focuses a task so keyboard nav works immediately
  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (rows.length === 0) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;

      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable ||
          active.getAttribute('role') === 'treeitem')
      ) {
        return;
      }

      e.preventDefault();
      if (selectedId && rowRefs.current.has(selectedId)) {
        focusRow(selectedId);
      } else {
        const target = e.key === 'ArrowDown' ? rows[0] : rows[rows.length - 1];
        focusRow(target.task.id);
      }
    };

    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [rows, selectedId]);

  const quickSuggestions = useMemo(() => {
    if (readOnly || !reuseArchivedTasks || quickSuggestionsDismissed) return [];
    return findArchivedTaskSuggestions(archivedTasks, quickTitle, 6);
  }, [archivedTasks, quickSuggestionsDismissed, quickTitle, readOnly, reuseArchivedTasks]);

  const inlineSuggestions = useMemo(() => {
    if (
      readOnly ||
      !reuseArchivedTasks ||
      inlineSubtaskParentId === null ||
      inlineSuggestionsDismissed
    ) {
      return [];
    }
    return findArchivedTaskSuggestions(archivedTasks, inlineSubtaskTitle, 6);
  }, [
    archivedTasks,
    inlineSubtaskParentId,
    inlineSubtaskTitle,
    inlineSuggestionsDismissed,
    readOnly,
    reuseArchivedTasks,
  ]);

  useEffect(() => {
    setQuickHighlightedIdx(-1);
  }, [quickTitle, quickSuggestions.length]);

  useEffect(() => {
    setInlineHighlightedIdx(-1);
  }, [inlineSubtaskTitle, inlineSuggestions.length]);

  const startInlineSubtask = (parentId: string) => {
    if (collapsedIds.has(parentId)) {
      onToggleCollapse(parentId);
    }
    setInlineSubtaskTitle('');
    setInlineSuggestionsDismissed(false);
    setInlineHighlightedIdx(-1);
    setInlineSubtaskParentId(parentId);
  };

  const focusTaskWhenReady = (taskId: string) => {
    if (rowRefs.current.has(taskId)) {
      focusRow(taskId);
    } else {
      pendingFocusIdRef.current = taskId;
      setSelectedId(taskId);
    }
  };

  const commitInlineSubtask = async () => {
    const parentId = inlineSubtaskParentId;
    const trimmed = inlineSubtaskTitle.trim();
    setInlineSubtaskParentId(null);
    setInlineSubtaskTitle('');
    setInlineSuggestionsDismissed(false);
    setInlineHighlightedIdx(-1);
    if (parentId && trimmed) {
      await onQuickCreate(trimmed, parentId);
      focusTaskWhenReady(parentId);
    }
  };

  const handleSelectInlineSuggestion = async (archivedTask: Task) => {
    const parentId = inlineSubtaskParentId;
    setInlineSubtaskParentId(null);
    setInlineSubtaskTitle('');
    setInlineSuggestionsDismissed(false);
    setInlineHighlightedIdx(-1);
    if (parentId) {
      await onReuseArchivedTask(archivedTask.id, parentId);
      focusTaskWhenReady(parentId);
    }
  };

  const cancelInlineSubtask = () => {
    const parentId = inlineSubtaskParentId;
    setInlineSubtaskParentId(null);
    setInlineSubtaskTitle('');
    setInlineSuggestionsDismissed(false);
    setInlineHighlightedIdx(-1);
    if (parentId) {
      window.setTimeout(() => focusRow(parentId), 0);
    }
  };

  const handleRowKeyDown = (e: React.KeyboardEvent, row: FlatRow, index: number) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (index < rows.length - 1) focusRow(rows[index + 1].task.id);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (index > 0) focusRow(rows[index - 1].task.id);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (row.hasChildren && row.isCollapsed) {
        onToggleCollapse(row.task.id);
      } else if (row.hasChildren && index < rows.length - 1) {
        focusRow(rows[index + 1].task.id);
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (row.hasChildren && !row.isCollapsed) {
        onToggleCollapse(row.task.id);
      } else if (row.task.parentId && liveMap.has(row.task.parentId)) {
        focusRow(row.task.parentId);
      }
    } else if (e.key === ' ') {
      e.preventDefault();
      onToggleComplete(row.task.id);
    } else if (e.key === 'Enter' && e.shiftKey) {
      e.preventDefault();
      startInlineSubtask(row.task.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      onEditTask(row.task);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onRequestDelete(row.task);
    }
  };

  // --- Google Keep-style Pointer Drag & Drop with Ghost Placeholder & Spacing ---
  const computeDropTarget = (
    clientX: number,
    clientY: number,
    taskId: string,
    taskTitle: string,
    startX: number,
  ): DragState => {
    // Compare against the stable initial row midpoints captured at drag start so opening
    // the ghost spacing slot never causes jitter or oscillation.
    const snapshots = rowSnapshotsRef.current;
    let dropIndex = rows.length;
    for (let i = 0; i < snapshots.length; i++) {
      if (clientY < snapshots[i].midY) {
        dropIndex = i;
        break;
      }
    }

    // Find the nearest preceding row that is not the dragged task or its descendant
    let prevRow: FlatRow | null = null;
    for (let i = dropIndex - 1; i >= 0; i--) {
      if (!excludedDuringDragRef.current.has(rows[i].task.id)) {
        prevRow = rows[i];
        break;
      }
    }

    if (!prevRow) {
      return {
        taskId,
        taskTitle,
        startX,
        dropIndex,
        targetParentId: null,
        targetDepth: 0,
        targetLabel: 'Root level',
      };
    }

    // Horizontal offset shifts the target hierarchy level up/down
    const draggedRow = rows.find((r) => r.task.id === taskId);
    const baseDepth = draggedRow ? draggedRow.depth : 0;
    const depthShift = Math.round((clientX - startX) / INDENT_STEP);
    const desiredDepth = Math.max(0, Math.min(prevRow.depth + 1, baseDepth + depthShift));

    if (desiredDepth === 0) {
      return {
        taskId,
        taskTitle,
        startX,
        dropIndex,
        targetParentId: null,
        targetDepth: 0,
        targetLabel: 'Root level',
      };
    }

    // Walk up from prevRow to find the ancestor at depth = desiredDepth - 1
    let candidateParentId: string | null = prevRow.task.id;
    let candidateDepth = prevRow.depth;
    while (candidateDepth > desiredDepth - 1 && candidateParentId !== null) {
      candidateParentId = liveMap.get(candidateParentId)?.parentId ?? null;
      candidateDepth -= 1;
    }

    if (candidateParentId !== null && wouldCreateCycle(taskId, candidateParentId, liveMap)) {
      candidateParentId = prevRow.task.parentId;
    }

    const parentTask = candidateParentId ? liveMap.get(candidateParentId) : undefined;
    return {
      taskId,
      taskTitle,
      startX,
      dropIndex,
      targetParentId: candidateParentId,
      targetDepth: parentTask ? Math.min(desiredDepth, prevRow.depth + 1) : 0,
      targetLabel: parentTask
        ? `Subtask of “${parentTask.title.length > 20 ? `${parentTask.title.slice(0, 20)}…` : parentTask.title}”`
        : 'Root level',
    };
  };

  const handleDragStart = (e: React.PointerEvent<HTMLButtonElement>, task: Task) => {
    e.preventDefault();
    e.stopPropagation();
    const handleEl = e.currentTarget;
    handleEl.setPointerCapture(e.pointerId);

    const excluded = new Set<string>([task.id, ...getDescendantIds(task.id, childrenMap)]);
    excludedDuringDragRef.current = excluded;

    // Capture stable midpoints of all current rows before inserting the ghost placeholder
    rowSnapshotsRef.current = rows.map((r) => {
      const el = rowRefs.current.get(r.task.id);
      if (!el) return { id: r.task.id, midY: 0 };
      const rect = el.getBoundingClientRect();
      return { id: r.task.id, midY: rect.top + rect.height / 2 };
    });

    const initial = computeDropTarget(e.clientX, e.clientY, task.id, task.title, e.clientX);
    dragRef.current = initial;
    setDrag(initial);

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const next = computeDropTarget(
        ev.clientX,
        ev.clientY,
        dragRef.current.taskId,
        dragRef.current.taskTitle,
        dragRef.current.startX,
      );
      dragRef.current = next;
      setDrag(next);
    };

    const onEnd = () => {
      handleEl.removeEventListener('pointermove', onMove);
      handleEl.removeEventListener('pointerup', onEnd);
      handleEl.removeEventListener('pointercancel', onEnd);

      const finalDrag = dragRef.current;
      dragRef.current = null;
      excludedDuringDragRef.current = new Set();
      rowSnapshotsRef.current = [];
      setDrag(null);

      if (!finalDrag) return;
      const draggedTask = liveMap.get(finalDrag.taskId);
      if (!draggedTask) return;

      const { targetParentId, dropIndex } = finalDrag;

      // Compute new sibling order within targetParentId
      const currentTargetSiblings = (childrenMap.get(targetParentId) ?? []).map((t) => t.id);
      const orderKey = targetParentId ?? '__root__';
      const existingCustom = manualSiblingOrder[orderKey];
      const siblingIds = existingCustom
        ? [
            ...existingCustom.filter((id) => currentTargetSiblings.includes(id)),
            ...currentTargetSiblings.filter((id) => !existingCustom.includes(id)),
          ]
        : [...currentTargetSiblings];

      const filteredSiblings = siblingIds.filter((id) => id !== finalDrag.taskId);

      // Find the row right after dropIndex that belongs to targetParentId
      let insertIdx = filteredSiblings.length;
      for (let i = dropIndex; i < rows.length; i++) {
        const r = rows[i];
        if (r.task.id === finalDrag.taskId) continue;
        if (r.task.parentId === targetParentId) {
          const foundIdx = filteredSiblings.indexOf(r.task.id);
          if (foundIdx !== -1) {
            insertIdx = foundIdx;
            break;
          }
        }
      }

      filteredSiblings.splice(insertIdx, 0, finalDrag.taskId);
      setManualSiblingOrder((prev) => ({
        ...prev,
        [orderKey]: filteredSiblings,
      }));

      // Persist reparenting to IndexedDB if the parent changed
      if (draggedTask.parentId !== targetParentId) {
        void onReparentTask(finalDrag.taskId, targetParentId);
      }
    };

    handleEl.addEventListener('pointermove', onMove);
    handleEl.addEventListener('pointerup', onEnd);
    handleEl.addEventListener('pointercancel', onEnd);
  };

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickHighlightedIdx >= 0 && quickHighlightedIdx < quickSuggestions.length) {
      const selected = quickSuggestions[quickHighlightedIdx];
      setQuickTitle('');
      setQuickHighlightedIdx(-1);
      setQuickSuggestionsDismissed(false);
      await onReuseArchivedTask(selected.id, null);
      return;
    }
    const trimmed = quickTitle.trim();
    if (!trimmed) return;
    setQuickTitle('');
    setQuickHighlightedIdx(-1);
    setQuickSuggestionsDismissed(false);
    await onQuickCreate(trimmed, null);
  };

  const handleSelectQuickSuggestion = async (archivedTask: Task) => {
    setQuickTitle('');
    setQuickHighlightedIdx(-1);
    setQuickSuggestionsDismissed(false);
    await onReuseArchivedTask(archivedTask.id, null);
  };

  // Ghost placeholder slot aligned with the task checkbox/title edge (offset past drag handle + chevron
  // so it stays clear of the user's thumb/pointer and clearly shows the target indentation level)
  const renderGhostSlot = (idx: number) => {
    if (!drag || drag.dropIndex !== idx) return null;
    const indentPx = Math.min(drag.targetDepth, 10) * INDENT_STEP;
    return (
      <div
        className="flex items-center gap-1.5 border-l-[3px] border-l-transparent bg-slate-50/70 px-2 py-1.5 dark:bg-slate-950/50 sm:gap-2 sm:px-3"
        style={{ paddingLeft: `${8 + indentPx}px` }}
      >
        {/* Keep same left offset as drag handle (w-5) + chevron (w-5) */}
        <span aria-hidden="true" className="h-6 w-5 shrink-0" />
        <span aria-hidden="true" className="h-5 w-5 shrink-0" />
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border-2 border-dashed border-indigo-400 bg-indigo-50/80 px-2.5 py-2 text-xs text-indigo-700 transition-all dark:border-indigo-500 dark:bg-indigo-950/40 dark:text-indigo-200">
          <span className="truncate font-semibold">{drag.taskTitle}</span>
          <span className="shrink-0 rounded-full bg-indigo-600/15 px-2 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-400/20 dark:text-indigo-200">
            {drag.targetLabel}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full w-full flex-col bg-slate-50/70 dark:bg-slate-950">
      {/* Toolbar (hidden on mobile to reclaim vertical space for the task list) */}
      <div className="hidden flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-900 sm:flex">
        <span className="font-medium text-slate-500 dark:text-slate-400">
          {Object.keys(manualSiblingOrder).length > 0
            ? 'Custom order · switch to Graph & back to re-sort'
            : 'Sorted by priority, then due date · drag handle to reorder or nest'}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onExpandAll}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronsUpDown className="h-3.5 w-3.5" />
            Expand
          </button>
          <button
            type="button"
            onClick={onCollapseAll}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ChevronsDownUp className="h-3.5 w-3.5" />
            Collapse
          </button>
        </div>
      </div>

      {/* Scrollable hierarchical outliner */}
      <div className="custom-scrollbar flex-1 overflow-y-auto px-3 py-3 pb-8 sm:px-6 sm:py-4">
        <div className="mx-auto max-w-4xl space-y-3">
          {rows.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {visibleTaskIds !== null ? 'No matching tasks found.' : 'No tasks yet.'}
              </p>
              <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">
                Add a task below to start building your hierarchy.
              </p>
            </div>
          ) : (
            <div
              role="tree"
              aria-label="Hierarchical task list"
              className={`${inlineSubtaskParentId !== null ? 'overflow-visible' : 'overflow-hidden'} rounded-2xl border border-slate-200 bg-white shadow-xs divide-y divide-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800`}
            >
              {rows.map((row, idx) => {
                const { task } = row;
                const state = visualStates.get(task.id) ?? 'active';
                const dueLabel = formatDueDate(task.dueDate);
                const isSelected = selectedId === task.id;
                const isDragged = drag?.taskId === task.id;
                const indentPx = Math.min(row.depth, 10) * INDENT_STEP;
                const childIndentPx = Math.min(row.depth + 1, 10) * INDENT_STEP;

                return (
                  <div key={task.id}>
                    {renderGhostSlot(idx)}
                    <div
                      ref={(el) => {
                        if (el) rowRefs.current.set(task.id, el);
                        else rowRefs.current.delete(task.id);
                      }}
                      role="treeitem"
                      tabIndex={0}
                      aria-level={row.depth + 1}
                      aria-expanded={row.hasChildren ? !row.isCollapsed : undefined}
                      onFocus={() => setSelectedId(task.id)}
                      onKeyDown={(e) => handleRowKeyDown(e, row, idx)}
                      className={`group flex items-center gap-1.5 border-l-[3px] bg-white px-2 py-2.5 text-sm transition-all outline-none dark:bg-slate-900 sm:gap-2 sm:px-3 ${ROW_ACCENT_BORDER[state]} ${
                        isDragged
                          ? 'opacity-30 bg-slate-100 dark:bg-slate-800/60'
                          : isSelected
                            ? 'ring-1 ring-inset ring-indigo-300 dark:ring-indigo-600'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/50'
                      }`}
                      style={{ paddingLeft: `${8 + indentPx}px` }}
                    >
                      {/* Drag handle (touch + mouse) */}
                      {!readOnly && (
                        <button
                          type="button"
                          onPointerDown={(e) => handleDragStart(e, task)}
                          aria-label={`Drag to reorder ${task.title}`}
                          title="Drag up/down to reorder, left/right to nest or un-nest"
                          className="flex h-6 w-5 shrink-0 touch-none items-center justify-center rounded text-slate-300 hover:bg-slate-100 hover:text-slate-600 active:cursor-grabbing dark:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300 cursor-grab"
                        >
                          <GripVertical className="h-4 w-4" />
                        </button>
                      )}

                      {/* Collapse / expand button */}
                      <div className="flex h-5 w-5 shrink-0 items-center justify-center">
                        {row.hasChildren && (
                          <button
                            type="button"
                            onClick={() => onToggleCollapse(task.id)}
                            aria-label={row.isCollapsed ? 'Expand subtasks' : 'Collapse subtasks'}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            {row.isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {/* Checkbox */}
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => onToggleComplete(task.id)}
                        aria-label={task.completed ? 'Mark as undone' : 'Mark as done'}
                        className={`flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition-colors ${readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'} ${
                          task.completed
                            ? 'border-emerald-500 bg-emerald-500 text-white'
                            : state === 'parent-completed'
                              ? 'border-amber-400 bg-white text-transparent hover:border-amber-500 dark:bg-slate-900'
                              : state === 'overdue'
                                ? 'border-rose-400 bg-white text-transparent hover:bg-rose-50 dark:bg-slate-900 dark:hover:bg-rose-950/40'
                                : 'border-slate-300 bg-white text-transparent hover:border-indigo-400 dark:border-slate-600 dark:bg-slate-900 dark:hover:border-indigo-400'
                        }`}
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                      </button>

                      {/* Title (tap/click to edit) */}
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onEditTask(task)}
                          className={`block w-full truncate text-left text-xs sm:text-sm cursor-pointer ${TITLE_STYLE[state]}`}
                        >
                          {task.title}
                        </button>
                      </div>

                      {/* Badges */}
                      <div className="flex shrink-0 items-center gap-1.5">
                        {task.assigneeEmail && (() => {
                          const collab = collaboratorByEmail.get(task.assigneeEmail.toLowerCase());
                          const label = collab?.name ?? task.assigneeEmail;
                          const initials = label.slice(0, 2).toUpperCase();
                          return collab?.picture ? (
                            <img
                              src={collab.picture}
                              alt={label}
                              title={`Assigned to ${label}`}
                              referrerPolicy="no-referrer"
                              className="h-5 w-5 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                            />
                          ) : (
                            <span
                              title={`Assigned to ${label}`}
                              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[9px] font-bold text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-200"
                            >
                              {initials}
                            </span>
                          );
                        })()}

                        {row.totalDescendantCount > 0 && (
                          <span
                            className="hidden rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400 sm:inline"
                            title="Completed / total nested subtasks"
                          >
                            {row.completedDescendantCount}/{row.totalDescendantCount}
                          </span>
                        )}

                        {task.priority !== 'none' && (
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${PRIORITY_BADGE[task.priority]}`}
                          >
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                        )}

                        {dueLabel && (
                          <span
                            className={`hidden items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium leading-none sm:inline-flex ${
                              state === 'overdue'
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            <Calendar className="h-2.5 w-2.5" />
                            {dueLabel}
                          </span>
                        )}
                      </div>

                      {/* Actions (Edit button hidden on mobile since tapping task name opens Edit) */}
                      {!readOnly && (
                        <div className="flex shrink-0 items-center gap-0.5 opacity-85 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => startInlineSubtask(task.id)}
                            title="Add subtask underneath (Shift+Enter)"
                            aria-label={`Add subtask under ${task.title}`}
                            className="rounded p-1 text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 dark:text-slate-400 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300 cursor-pointer"
                          >
                            <CornerDownRight className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditTask(task)}
                            title="Edit task (Enter)"
                            aria-label="Edit task"
                            className="hidden rounded p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white sm:inline-flex cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          {task.completed && (
                            <button
                              type="button"
                              onClick={() => onArchiveTask(task.id)}
                              title="Archive completed task"
                              aria-label={`Archive ${task.title}`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-white cursor-pointer"
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRequestDelete(task)}
                            title="Delete task (Del)"
                            aria-label="Delete task"
                            className="rounded p-1 text-slate-500 hover:bg-rose-100/70 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Inline in-place subtask input aligned to exact child task geometry */}
                    {inlineSubtaskParentId === task.id && (
                      <div className="relative">
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (
                              inlineHighlightedIdx >= 0 &&
                              inlineHighlightedIdx < inlineSuggestions.length
                            ) {
                              void handleSelectInlineSuggestion(
                                inlineSuggestions[inlineHighlightedIdx],
                              );
                              return;
                            }
                            void commitInlineSubtask();
                          }}
                          className="flex items-center gap-1.5 border-t border-l-[3px] border-t-indigo-100 border-l-transparent bg-indigo-50/40 px-2 py-2.5 dark:border-t-indigo-900/40 dark:bg-indigo-950/25 sm:gap-2 sm:px-3"
                          style={{ paddingLeft: `${8 + childIndentPx}px` }}
                        >
                          {/* Match drag handle (w-5) + chevron (w-5) + checkbox (w-4.5) of a real child row */}
                          <span aria-hidden="true" className="h-6 w-5 shrink-0" />
                          <span aria-hidden="true" className="h-5 w-5 shrink-0" />
                          <span
                            aria-hidden="true"
                            className="h-4.5 w-4.5 shrink-0 rounded-md border border-dashed border-indigo-400 bg-white dark:border-indigo-500 dark:bg-slate-900"
                          />
                          <input
                            ref={inlineInputRef}
                            type="text"
                            autoComplete="off"
                            maxLength={300}
                            value={inlineSubtaskTitle}
                            onChange={(e) => {
                              setInlineSubtaskTitle(e.target.value);
                              setInlineSuggestionsDismissed(false);
                            }}
                            onKeyDown={(e) => {
                              if (inlineSuggestions.length > 0) {
                                if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  setInlineHighlightedIdx(
                                    (prev) => (prev + 1) % inlineSuggestions.length,
                                  );
                                  return;
                                }
                                if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  setInlineHighlightedIdx((prev) =>
                                    prev <= 0 ? inlineSuggestions.length - 1 : prev - 1,
                                  );
                                  return;
                                }
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setInlineSuggestionsDismissed(true);
                                  setInlineHighlightedIdx(-1);
                                  return;
                                }
                              }
                              if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelInlineSubtask();
                              }
                            }}
                            onBlur={() => {
                              void commitInlineSubtask();
                            }}
                            placeholder={`New subtask under “${task.title}”...`}
                            aria-label={`New subtask under ${task.title}`}
                            className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500 sm:text-sm"
                          />
                          <button
                            type="submit"
                            onMouseDown={(e) => e.preventDefault()}
                            disabled={!inlineSubtaskTitle.trim()}
                            aria-label="Save subtask"
                            className="rounded-md bg-indigo-600 p-1 text-white hover:bg-indigo-700 disabled:opacity-40 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={cancelInlineSubtask}
                            aria-label="Cancel new subtask"
                            className="rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </form>
                        <ArchivedTaskSuggestions
                          suggestions={inlineSuggestions}
                          liveMap={liveMap}
                          activeIndex={inlineHighlightedIdx}
                          onHoverIndex={setInlineHighlightedIdx}
                          onSelect={(t) => void handleSelectInlineSuggestion(t)}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
              {renderGhostSlot(rows.length)}
            </div>
          )}

          {/* Quick-add bar */}
          {!readOnly && (
            <div className="relative">
              <ArchivedTaskSuggestions
                suggestions={quickSuggestions}
                liveMap={liveMap}
                activeIndex={quickHighlightedIdx}
                onHoverIndex={setQuickHighlightedIdx}
                onSelect={(t) => void handleSelectQuickSuggestion(t)}
                placement="above"
              />
              <form
                onSubmit={handleQuickAddSubmit}
                className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <Plus className="ml-1 h-4 w-4 shrink-0 text-slate-400" />
                <input
                  ref={quickInputRef}
                  type="text"
                  autoComplete="off"
                  maxLength={300}
                  value={quickTitle}
                  onChange={(e) => {
                    setQuickTitle(e.target.value);
                    setQuickSuggestionsDismissed(false);
                  }}
                  onKeyDown={(e) => {
                    if (quickSuggestions.length === 0) return;
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setQuickHighlightedIdx((prev) => (prev + 1) % quickSuggestions.length);
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setQuickHighlightedIdx((prev) =>
                        prev <= 0 ? quickSuggestions.length - 1 : prev - 1,
                      );
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setQuickSuggestionsDismissed(true);
                      setQuickHighlightedIdx(-1);
                    }
                  }}
                  placeholder="Quick add root task..."
                  className="flex-1 bg-transparent text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500 sm:text-sm"
                />
                <button
                  type="submit"
                  disabled={!quickTitle.trim()}
                  className="btn-primary rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-35"
                >
                  Add
                </button>
              </form>
            </div>
          )}

          {/* Collapsible Archived section (Google Keep-style) */}
          {archivedRoots.length > 0 && (
            <section
              aria-label="Archived tasks"
              className="overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-100/70 dark:border-slate-800 dark:bg-slate-900/50"
            >
              <button
                type="button"
                onClick={() => setArchiveOpen((prev) => !prev)}
                aria-expanded={archiveOpen}
                className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-slate-500 transition-colors hover:bg-slate-200/50 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-200 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  {archiveOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <Archive className="h-3.5 w-3.5 shrink-0" />
                  <span>Archived ({archivedRoots.length})</span>
                </span>
                {visibleArchivedTaskIds !== null && archivedMatchCount > 0 && !archiveOpen && (
                  <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300">
                    {archivedMatchCount} archived {archivedMatchCount === 1 ? 'match' : 'matches'}
                  </span>
                )}
              </button>

              {archiveOpen && (
                <div className="divide-y divide-slate-200/60 border-t border-slate-200/80 dark:divide-slate-800/80 dark:border-slate-800">
                  {archivedRows.length === 0 ? (
                    <div className="px-4 py-5 text-center text-xs text-slate-400 dark:text-slate-500">
                      No archived tasks match your search.
                    </div>
                  ) : (
                    archivedRows.map((row) => {
                      const { task } = row;
                      const indentPx = Math.min(row.depth, 10) * INDENT_STEP;
                      const archivedDateLabel =
                        row.depth === 0 && task.archivedAt
                          ? new Date(task.archivedAt).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })
                          : null;
                      const activeParent =
                        row.depth === 0 && task.parentId ? liveMap.get(task.parentId) : undefined;
                      const openCount = task.openCount ?? 1;
                      const closedCount = task.closedCount ?? (task.archivedAt != null ? 1 : 0);

                      return (
                        <div
                          key={task.id}
                          className="group flex items-center gap-1.5 bg-slate-50/70 px-2.5 py-2 text-xs text-slate-400 dark:bg-slate-950/40 dark:text-slate-500 sm:gap-2 sm:px-3.5 sm:text-sm"
                          style={{ paddingLeft: `${12 + indentPx}px` }}
                        >
                          {/* Expand / collapse archived subtree */}
                          <div className="flex h-5 w-5 shrink-0 items-center justify-center">
                            {row.hasChildren && (
                              <button
                                type="button"
                                onClick={() => toggleArchivedExpand(task.id)}
                                aria-label={
                                  row.isCollapsed ? 'Expand archived subtasks' : 'Collapse archived subtasks'
                                }
                                className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300 cursor-pointer"
                              >
                                {row.isCollapsed ? (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                              </button>
                            )}
                          </div>

                          {/* Muted completion indicator */}
                          <span
                            aria-hidden="true"
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                              task.completed
                                ? 'border-slate-300 bg-slate-300 text-white dark:border-slate-700 dark:bg-slate-700 dark:text-slate-400'
                                : 'border-slate-300 bg-transparent text-transparent dark:border-slate-700'
                            }`}
                          >
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>

                          {/* Muted title + optional active parent breadcrumb */}
                          <div className="min-w-0 flex-1">
                            <span
                              className={`block truncate ${
                                task.completed ? 'line-through decoration-slate-400/70' : ''
                              }`}
                            >
                              {task.title}
                            </span>
                            {activeParent && (
                              <span className="block truncate text-[10px] text-slate-400/90 dark:text-slate-500">
                                under “{activeParent.title}”
                              </span>
                            )}
                          </div>

                          {/* Metadata badges */}
                          <div className="flex shrink-0 items-center gap-1.5">
                            {row.totalDescendantCount > 0 && (
                              <span
                                className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                                title="Completed / total nested subtasks"
                              >
                                {row.completedDescendantCount}/{row.totalDescendantCount}
                              </span>
                            )}
                            {closedCount > 1 && (
                              <span
                                className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                                title={`Opened ${openCount}× · Closed ${closedCount}×`}
                              >
                                ×{closedCount}
                              </span>
                            )}
                            {archivedDateLabel && (
                              <span className="hidden text-[10px] text-slate-400 dark:text-slate-500 sm:inline">
                                {archivedDateLabel}
                              </span>
                            )}
                          </div>

                          {/* Actions on archived root rows */}
                          {row.depth === 0 && !readOnly && (
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={() => onUnarchiveTask(task.id)}
                                title="Restore task (reopens as active)"
                                aria-label={`Restore ${task.title}`}
                                className="rounded p-1 text-slate-500 hover:bg-indigo-50 hover:text-indigo-600 dark:text-slate-400 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300 cursor-pointer"
                              >
                                <ArchiveRestore className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestDelete(task)}
                                title="Delete archived task"
                                aria-label={`Delete ${task.title}`}
                                className="rounded p-1 text-slate-400 hover:bg-rose-100/70 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </section>
          )}

          {/* Subtle keyboard hint */}
          <p className="hidden text-center text-[11px] text-slate-400 dark:text-slate-500 sm:block">
            Tip: Use{' '}
            <kbd className="rounded bg-slate-200/70 px-1 dark:bg-slate-800">↑↓</kbd> navigate,{' '}
            <kbd className="rounded bg-slate-200/70 px-1 dark:bg-slate-800">←→</kbd>{' '}
            collapse/expand,{' '}
            <kbd className="rounded bg-slate-200/70 px-1 dark:bg-slate-800">Space</kbd> toggle done,{' '}
            <kbd className="rounded bg-slate-200/70 px-1 dark:bg-slate-800">Enter</kbd> edit,{' '}
            <kbd className="rounded bg-slate-200/70 px-1 dark:bg-slate-800">Shift+Enter</kbd> add
            subtask,{' '}
            <kbd className="rounded bg-slate-200/70 px-1 dark:bg-slate-800">N</kbd> new task,{' '}
            <kbd className="inline-flex items-center gap-0.5 rounded bg-slate-200/70 px-1 align-baseline dark:bg-slate-800">
              <span>Ctrl/</span>
              <Command className="h-2.5 w-2.5" aria-label="Cmd" />
              <span>+Z</span>
            </kbd>{' '}
            undo,{' '}
            <kbd className="inline-flex items-center gap-0.5 rounded bg-slate-200/70 px-1 align-baseline dark:bg-slate-800">
              <span>Ctrl/</span>
              <Command className="h-2.5 w-2.5" aria-label="Cmd" />
              <span>+Y</span>
            </kbd>{' '}
            redo.
          </p>
        </div>
      </div>
    </div>
  );
}
