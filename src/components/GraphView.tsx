import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  Edit3,
  Maximize2,
  Plus,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatDueDate, getSubtreeStats, PRIORITY_LABELS } from '../lib/tree';
import type { FabPosition, ListCollaborator, Priority, Task, VisualState } from '../types/task';

interface GraphViewProps {
  childrenMap: Map<string | null, Task[]>;
  visualStates: Map<string, VisualState>;
  visibleTaskIds: Set<string> | null;
  fabPosition: FabPosition;
  collaborators?: ListCollaborator[];
  readOnly?: boolean;
  onToggleComplete: (taskId: string) => void;
  onAddSubtask: (parentId: string | null) => void;
  onEditTask: (task: Task) => void;
  onRequestDelete: (task: Task) => void;
}

const NODE_WIDTH = 248;
const NODE_HEIGHT = 96;
const H_GAP = 64;
const V_GAP = 22;
const ROOT_GROUP_GAP = 40;
const PADDING = 60;
const DRAG_THRESHOLD_PX = 6;

interface LayoutNode {
  task: Task;
  x: number;
  y: number;
  depth: number;
  totalDescendantCount: number;
  completedDescendantCount: number;
}

interface LayoutEdge {
  id: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  state: VisualState;
}

const PRIORITY_BADGE: Record<Priority, string> = {
  high: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800',
  medium:
    'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
  low: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
  none: 'hidden',
};

/**
 * Uniform white card background (dark slate in dark mode).
 * Only the border carries the semantic state color (green, amber/yellow, red).
 */
const NODE_BORDER: Record<VisualState, string> = {
  completed: 'border-emerald-500 bg-white dark:border-emerald-500 dark:bg-slate-900',
  'parent-completed': 'border-amber-400 bg-white dark:border-amber-400 dark:bg-slate-900',
  overdue: 'border-rose-500 bg-white dark:border-rose-500 dark:bg-slate-900',
  active:
    'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-slate-600',
};

const TITLE_STYLE: Record<VisualState, string> = {
  completed: 'text-emerald-700 line-through decoration-emerald-500/80 dark:text-emerald-400',
  'parent-completed': 'text-amber-700 line-through decoration-amber-500/80 dark:text-amber-400',
  overdue: 'text-rose-700 font-semibold dark:text-rose-400',
  active: 'text-slate-900 dark:text-slate-100',
};

const EDGE_STROKE: Record<VisualState, string> = {
  completed: 'stroke-emerald-400 dark:stroke-emerald-500/80',
  'parent-completed': 'stroke-amber-400 dark:stroke-amber-400/80',
  overdue: 'stroke-rose-400 dark:stroke-rose-500/80',
  active: 'stroke-slate-300 dark:stroke-slate-600',
};

export function GraphView({
  childrenMap,
  visualStates,
  visibleTaskIds,
  fabPosition,
  collaborators = [],
  readOnly = false,
  onToggleComplete,
  onAddSubtask,
  onEditTask,
  onRequestDelete,
}: GraphViewProps) {
  const collaboratorByEmail = useMemo(() => {
    const map = new Map<string, ListCollaborator>();
    for (const c of collaborators) map.set(c.email.toLowerCase(), c);
    return map;
  }, [collaborators]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState({ x: 40, y: 40, scale: 1 });
  const [isDragging, setIsDragging] = useState(false);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, originX: 0, originY: 0 });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    initialDist: number;
    initialScale: number;
    graphMidX: number;
    graphMidY: number;
  } | null>(null);
  // Suppress accidental click events fired right after panning or pinching
  const suppressClickRef = useRef(false);

  // Compute deterministic tidy horizontal tree layout (always expanded in Graph view)
  const layout = useMemo(() => {
    const nodes: LayoutNode[] = [];
    const edges: LayoutEdge[] = [];

    const isVisible = (taskId: string) => visibleTaskIds === null || visibleTaskIds.has(taskId);

    const getVisibleChildren = (parentId: string | null): Task[] => {
      return (childrenMap.get(parentId) ?? []).filter((t) => isVisible(t.id));
    };

    const roots: Task[] = getVisibleChildren(null);

    // Iterative pre-order walk followed by reverse post-order height calculation
    const visitedOrder = new Set<string>();
    const order: Task[] = [];
    const traversalStack: Task[] = [];
    for (let i = roots.length - 1; i >= 0; i -= 1) {
      traversalStack.push(roots[i]);
    }
    while (traversalStack.length > 0) {
      const curr = traversalStack.pop()!;
      if (visitedOrder.has(curr.id)) continue;
      visitedOrder.add(curr.id);
      order.push(curr);
      const kids = getVisibleChildren(curr.id);
      for (let i = kids.length - 1; i >= 0; i -= 1) {
        if (!visitedOrder.has(kids[i].id)) {
          traversalStack.push(kids[i]);
        }
      }
    }

    const subtreeHeightCache = new Map<string, number>();
    for (let i = order.length - 1; i >= 0; i -= 1) {
      const task = order[i];
      const kids = getVisibleChildren(task.id);
      if (kids.length === 0) {
        subtreeHeightCache.set(task.id, NODE_HEIGHT);
      } else {
        let sum = 0;
        for (let j = 0; j < kids.length; j += 1) {
          sum += subtreeHeightCache.get(kids[j].id) ?? NODE_HEIGHT;
          if (j > 0) sum += V_GAP;
        }
        subtreeHeightCache.set(task.id, Math.max(NODE_HEIGHT, sum));
      }
    }

    // Iterative top-down placement
    const placedIds = new Set<string>();
    const placeStack: { task: Task; depth: number; topY: number }[] = [];
    const rootPlacements: { task: Task; depth: number; topY: number }[] = [];
    let currentY = PADDING;
    for (let i = 0; i < roots.length; i += 1) {
      const r = roots[i];
      const h = subtreeHeightCache.get(r.id) ?? NODE_HEIGHT;
      rootPlacements.push({ task: r, depth: 0, topY: currentY });
      currentY += h + (i < roots.length - 1 ? ROOT_GROUP_GAP : 0);
    }
    for (let i = rootPlacements.length - 1; i >= 0; i -= 1) {
      placeStack.push(rootPlacements[i]);
    }

    while (placeStack.length > 0) {
      const { task, depth, topY } = placeStack.pop()!;
      if (placedIds.has(task.id)) continue;
      placedIds.add(task.id);

      const boxH = subtreeHeightCache.get(task.id) ?? NODE_HEIGHT;
      const x = PADDING + depth * (NODE_WIDTH + H_GAP);
      const y = topY + (boxH - NODE_HEIGHT) / 2;
      const stats = getSubtreeStats(task.id, childrenMap);

      nodes.push({
        task,
        x,
        y,
        depth,
        totalDescendantCount: stats.totalCount,
        completedDescendantCount: stats.completedCount,
      });

      const visibleKids = getVisibleChildren(task.id);
      if (visibleKids.length > 0) {
        let totalKidsH = 0;
        for (let i = 0; i < visibleKids.length; i += 1) {
          totalKidsH += subtreeHeightCache.get(visibleKids[i].id) ?? NODE_HEIGHT;
          if (i > 0) totalKidsH += V_GAP;
        }
        let cursorY = topY + (boxH - totalKidsH) / 2;
        const childPlacements: { task: Task; depth: number; topY: number }[] = [];
        for (const kid of visibleKids) {
          const kidH = subtreeHeightCache.get(kid.id) ?? NODE_HEIGHT;
          const kidCenterY = cursorY + kidH / 2;
          edges.push({
            id: `${task.id}->${kid.id}`,
            fromX: x + NODE_WIDTH,
            fromY: y + NODE_HEIGHT / 2,
            toX: x + NODE_WIDTH + H_GAP,
            toY: kidCenterY,
            state: visualStates.get(kid.id) ?? 'active',
          });
          childPlacements.push({ task: kid, depth: depth + 1, topY: cursorY });
          cursorY += kidH + V_GAP;
        }
        for (let i = childPlacements.length - 1; i >= 0; i -= 1) {
          placeStack.push(childPlacements[i]);
        }
      }
    }

    let maxX = 0;
    let maxY = 0;
    for (const n of nodes) {
      maxX = Math.max(maxX, n.x + NODE_WIDTH + PADDING);
      maxY = Math.max(maxY, n.y + NODE_HEIGHT + PADDING);
    }

    return {
      nodes,
      edges,
      width: Math.max(maxX, 400),
      height: Math.max(maxY, 300),
    };
  }, [childrenMap, visibleTaskIds, visualStates]);

  const fitView = useCallback(() => {
    const el = containerRef.current;
    if (!el || layout.nodes.length === 0) {
      setTransform({ x: 24, y: 24, scale: 1 });
      return;
    }
    const rect = el.getBoundingClientRect();
    const scaleX = (rect.width - 32) / layout.width;
    const scaleY = (rect.height - 64) / layout.height;
    const rawScale = Math.min(1.0, Math.max(0.4, Math.min(scaleX, scaleY)));
    const nextScale = Math.round(rawScale * 20) / 20;
    const offsetX = Math.round(Math.max(16, (rect.width - layout.width * nextScale) / 2));
    const offsetY = Math.round(Math.max(24, (rect.height - layout.height * nextScale) / 2));
    setTransform({ x: offsetX, y: offsetY, scale: nextScale });
  }, [layout.height, layout.nodes.length, layout.width]);

  // Fit synchronously before paint on mount
  useLayoutEffect(() => {
    fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Native non-passive wheel & Safari gesture handlers so trackpad pinch NEVER zooms the whole page
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onContainerWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;

      // Trackpad pinch-to-zoom (ctrlKey / metaKey) OR discrete mouse wheel tick -> focal zoom
      const isTrackpadPinch = e.ctrlKey || e.metaKey;
      const isDiscreteMouseWheel = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40);

      if (isTrackpadPinch || isDiscreteMouseWheel) {
        setTransform((prev) => {
          const factor = isTrackpadPinch
            ? Math.exp(-e.deltaY * 0.01)
            : e.deltaY < 0
              ? 1.12
              : 0.89;
          const nextScale = Math.min(2.0, Math.max(0.3, Math.round(prev.scale * factor * 1000) / 1000));
          const ratio = nextScale / prev.scale;
          return {
            scale: nextScale,
            x: Math.round(pointerX - (pointerX - prev.x) * ratio),
            y: Math.round(pointerY - (pointerY - prev.y) * ratio),
          };
        });
      } else {
        // Two-finger trackpad scroll -> smooth canvas pan
        setTransform((prev) => ({
          ...prev,
          x: Math.round(prev.x - e.deltaX),
          y: Math.round(prev.y - e.deltaY),
        }));
      }
    };

    // Guard against browser-wide page zoom if trackpad pinch starts slightly outside or drifts
    const preventPagePinchZoom = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    };

    // Safari macOS trackpad pinch uses proprietary gesturestart/gesturechange events
    let gestureStartScale = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      setTransform((prev) => {
        gestureStartScale = prev.scale;
        return prev;
      });
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (typeof ge.scale !== 'number') return;
      const rect = el.getBoundingClientRect();
      const pointerX = (ge.clientX ?? rect.left + rect.width / 2) - rect.left;
      const pointerY = (ge.clientY ?? rect.top + rect.height / 2) - rect.top;
      setTransform((prev) => {
        const nextScale = Math.min(
          2.0,
          Math.max(0.3, Math.round(gestureStartScale * ge.scale! * 1000) / 1000),
        );
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: Math.round(pointerX - (pointerX - prev.x) * ratio),
          y: Math.round(pointerY - (pointerY - prev.y) * ratio),
        };
      });
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
    };

    el.addEventListener('wheel', onContainerWheel, { passive: false });
    window.addEventListener('wheel', preventPagePinchZoom, { passive: false });
    el.addEventListener('gesturestart', onGestureStart, { passive: false });
    el.addEventListener('gesturechange', onGestureChange, { passive: false });
    el.addEventListener('gestureend', onGestureEnd, { passive: false });

    return () => {
      el.removeEventListener('wheel', onContainerWheel);
      window.removeEventListener('wheel', preventPagePinchZoom);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, []);

  // Allow panning and focal-point pinch-zoom even when gesture starts over a task node
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      suppressClickRef.current = false;
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        originX: transform.x,
        originY: transform.y,
      };
    } else if (pointersRef.current.size === 2) {
      // Starting a pinch anywhere (including over task cards) suppresses clicks
      suppressClickRef.current = true;
      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
      const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);

      pinchRef.current = {
        initialDist: dist || 1,
        initialScale: transform.scale,
        graphMidX: (midX - transform.x) / transform.scale,
        graphMidY: (midY - transform.y) / transform.scale,
      };
      dragRef.current.active = false;
      setIsDragging(false);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2 && pinchRef.current) {
      const el = containerRef.current;
      const rect = el?.getBoundingClientRect();
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) / 2 - (rect?.left ?? 0);
      const midY = (pts[0].y + pts[1].y) / 2 - (rect?.top ?? 0);

      const pinch = pinchRef.current;
      const nextScale = Math.min(
        2.0,
        Math.max(0.3, Math.round(pinch.initialScale * (dist / pinch.initialDist) * 1000) / 1000),
      );
      const nextX = Math.round(midX - pinch.graphMidX * nextScale);
      const nextY = Math.round(midY - pinch.graphMidY * nextScale);

      setTransform({ x: nextX, y: nextY, scale: nextScale });
      return;
    }

    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (!dragRef.current.moved) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        dragRef.current.moved = true;
        suppressClickRef.current = true;
        setIsDragging(true);
      }
      setTransform((prev) => ({
        ...prev,
        x: Math.round(dragRef.current.originX + dx),
        y: Math.round(dragRef.current.originY + dy),
      }));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchRef.current = null;
    }
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0];
      dragRef.current = {
        active: true,
        moved: true,
        startX: remaining.x,
        startY: remaining.y,
        originX: transform.x,
        originY: transform.y,
      };
    } else if (pointersRef.current.size === 0) {
      dragRef.current.active = false;
      dragRef.current.moved = false;
      setIsDragging(false);
    }
  };

  // Capture-phase click blocker so dragging or pinching over a node never accidentally triggers edit/toggle
  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  const zoomBy = (factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    setTransform((prev) => {
      const nextScale = Math.min(2.0, Math.max(0.3, Math.round(prev.scale * factor * 20) / 20));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: Math.round(cx - (cx - prev.x) * ratio),
        y: Math.round(cy - (cy - prev.y) * ratio),
      };
    });
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      {/* Main interactive canvas */}
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClickCapture={handleClickCapture}
        className={`graph-canvas-bg graph-pan-area relative flex-1 overflow-hidden ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {layout.nodes.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
              {visibleTaskIds !== null ? 'No matching tasks found.' : 'Your task graph is empty.'}
            </p>
            {visibleTaskIds === null && !readOnly && (
              <button
                type="button"
                onClick={() => onAddSubtask(null)}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Create first task
              </button>
            )}
          </div>
        ) : (
          /*
           * Two-layer pan/zoom to keep text & borders razor-sharp at ALL times:
           * - Outer wrapper handles integer-pixel 2D translate (no translate3d, no will-change-transform).
           * - Inner wrapper applies CSS `zoom` so the browser re-rasterizes glyphs, borders, and SVG
           *   vectors at native DPR instead of upscaling/downscaling a stale GPU bitmap texture.
           */
          <div
            className="absolute top-0 left-0"
            style={{
              transform: `translate(${Math.round(transform.x)}px, ${Math.round(transform.y)}px)`,
            }}
          >
            <div
              className="relative"
              style={{
                zoom: transform.scale,
                width: layout.width,
                height: layout.height,
              }}
            >
              {/* SVG connectors */}
              <svg
                className="pointer-events-none absolute inset-0 overflow-visible"
                width={layout.width}
                height={layout.height}
              >
                {layout.edges.map((edge) => {
                  const dx = Math.max(28, (edge.toX - edge.fromX) * 0.52);
                  const d = `M ${edge.fromX} ${edge.fromY} C ${edge.fromX + dx} ${edge.fromY}, ${
                    edge.toX - dx
                  } ${edge.toY}, ${edge.toX} ${edge.toY}`;

                  return (
                    <path
                      key={edge.id}
                      d={d}
                      fill="none"
                      strokeWidth={2}
                      strokeLinecap="round"
                      className={EDGE_STROKE[edge.state]}
                    />
                  );
                })}
              </svg>

              {/* HTML Task Nodes */}
              {layout.nodes.map((node) => {
                const { task } = node;
                const state = visualStates.get(task.id) ?? 'active';
                const dueLabel = formatDueDate(task.dueDate);

                return (
                  <div
                    key={task.id}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: NODE_WIDTH,
                      height: NODE_HEIGHT,
                    }}
                    className={`group absolute flex flex-col justify-between rounded-xl border-[1.5px] p-3 shadow-sm transition-shadow hover:shadow-md dark:shadow-slate-950/60 ${NODE_BORDER[state]}`}
                  >
                    {/* Top row: Checkbox + Title */}
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        disabled={readOnly}
                        onClick={() => onToggleComplete(task.id)}
                        aria-label={task.completed ? 'Mark as undone' : 'Mark as done'}
                        className={`mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition-colors ${readOnly ? 'cursor-default opacity-80' : 'cursor-pointer'} ${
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

                      <button
                        type="button"
                        onClick={() => onEditTask(task)}
                        className={`line-clamp-2 flex-1 text-left text-xs leading-snug font-medium cursor-pointer ${TITLE_STYLE[state]}`}
                        title={task.title}
                      >
                        {task.title}
                      </button>
                    </div>

                    {/* Bottom row: Meta pills + quick actions */}
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex min-w-0 items-center gap-1 overflow-hidden">
                        {task.priority !== 'none' && (
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${PRIORITY_BADGE[task.priority]}`}
                          >
                            {PRIORITY_LABELS[task.priority]}
                          </span>
                        )}

                        {dueLabel && (
                          <span
                            className={`inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] leading-none font-medium ${
                              state === 'overdue'
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            <Calendar className="h-2.5 w-2.5" />
                            {dueLabel}
                          </span>
                        )}

                        {node.totalDescendantCount > 0 && (
                          <span className="shrink-0 text-[10px] text-slate-400 dark:text-slate-500">
                            {node.completedDescendantCount}/{node.totalDescendantCount}
                          </span>
                        )}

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
                              className="h-4.5 w-4.5 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                            />
                          ) : (
                            <span
                              title={`Assigned to ${label}`}
                              className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[9px] font-bold text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-200"
                            >
                              {initials}
                            </span>
                          );
                        })()}
                      </div>

                      {/* Hover/touch actions */}
                      {!readOnly && (
                        <div className="flex shrink-0 items-center gap-0.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={() => onEditTask(task)}
                            title="Edit task"
                            aria-label="Edit task"
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestDelete(task)}
                            title="Delete task"
                            aria-label="Delete task"
                            className="rounded p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Quick Add Subtask (+) button on right edge */}
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => onAddSubtask(task.id)}
                        title="Add subtask"
                        aria-label={`Add subtask to ${task.title}`}
                        className="absolute top-1/2 -right-3 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-slate-300 bg-white text-slate-500 shadow-sm transition-colors hover:border-indigo-400 hover:bg-indigo-600 hover:text-white dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-600 dark:hover:text-white cursor-pointer"
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Bottom-left visual legend (desktop) */}
        <div className="pointer-events-none fixed bottom-3 left-3 z-10 hidden items-center gap-3 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 text-[10px] font-medium text-slate-600 shadow-sm backdrop-blur dark:border-slate-700 dark:bg-slate-900/90 dark:text-slate-300 sm:flex">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            Done
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-400" />
            Closed by parent
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            Overdue
          </span>
        </div>

        {/* Bottom canvas controls (opposite the mobile FAB to avoid overlap) */}
        <div
          className={`fixed bottom-4 z-10 flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur dark:border-slate-700 dark:bg-slate-900/95 sm:right-3 sm:bottom-3 sm:left-auto ${
            fabPosition === 'left' ? 'right-3' : 'left-3'
          }`}
        >
          <button
            type="button"
            onClick={() => zoomBy(0.82)}
            title="Zoom out"
            aria-label="Zoom out"
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[2.5rem] text-center text-[11px] font-medium text-slate-600 dark:text-slate-300">
            {Math.round(transform.scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => zoomBy(1.22)}
            title="Zoom in"
            aria-label="Zoom in"
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={fitView}
            title="Fit graph to screen"
            aria-label="Fit graph to screen"
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white cursor-pointer"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
