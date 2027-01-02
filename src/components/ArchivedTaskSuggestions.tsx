import { ArchiveRestore, FileText } from 'lucide-react';
import { PRIORITY_LABELS } from '../lib/tree';
import type { Priority, Task } from '../types/task';

interface ArchivedTaskSuggestionsProps {
  suggestions: Task[];
  liveMap: Map<string, Task>;
  activeIndex: number;
  onHoverIndex: (index: number) => void;
  onSelect: (task: Task) => void;
  placement?: 'below' | 'above';
}

const PRIORITY_DOT: Record<Priority, string> = {
  high: 'bg-rose-500',
  medium: 'bg-amber-500',
  low: 'bg-sky-500',
  none: '',
};

export function ArchivedTaskSuggestions({
  suggestions,
  liveMap,
  activeIndex,
  onHoverIndex,
  onSelect,
  placement = 'below',
}: ArchivedTaskSuggestionsProps) {
  if (suggestions.length === 0) return null;

  const positionClass =
    placement === 'above' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';

  return (
    <div
      role="listbox"
      aria-label="Matching archived tasks"
      className={`absolute left-0 right-0 z-40 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900 ${positionClass}`}
    >
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-3 py-1.5 text-[10px] font-semibold tracking-wide text-slate-500 uppercase dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
        <span>Archived matches</span>
        <span className="font-normal normal-case text-slate-400 dark:text-slate-500">
          Select to reopen &amp; reuse
        </span>
      </div>
      <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
        {suggestions.map((task, idx) => {
          const isHighlighted = idx === activeIndex;
          const parentTask = task.parentId ? liveMap.get(task.parentId) : undefined;
          const closedCount = task.closedCount ?? (task.archivedAt != null ? 1 : 0);
          const lastClosed = task.lastClosedAt ?? task.archivedAt ?? null;
          const lastClosedLabel = lastClosed
            ? new Date(lastClosed).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })
            : null;

          return (
            <button
              key={task.id}
              type="button"
              role="option"
              aria-selected={isHighlighted}
              onMouseEnter={() => onHoverIndex(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(task);
              }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors cursor-pointer ${
                isHighlighted
                  ? 'bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-100'
                  : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70'
              }`}
            >
              <ArchiveRestore className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium">{task.title}</span>
                  {task.priority !== 'none' && (
                    <span
                      title={`Priority: ${PRIORITY_LABELS[task.priority]}`}
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${PRIORITY_DOT[task.priority]}`}
                    />
                  )}
                  {task.notes && (
                    <FileText
                      className="h-3 w-3 shrink-0 text-slate-400 dark:text-slate-500"
                      aria-label="Has notes"
                    />
                  )}
                </div>
                {parentTask && (
                  <div className="truncate text-[10px] text-slate-400 dark:text-slate-500">
                    under “{parentTask.title}”
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-400 dark:text-slate-500">
                {closedCount > 0 && (
                  <span
                    className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                    title={`Archived ${closedCount} ${closedCount === 1 ? 'time' : 'times'}`}
                  >
                    ×{closedCount}
                  </span>
                )}
                {lastClosedLabel && <span className="hidden sm:inline">{lastClosedLabel}</span>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
