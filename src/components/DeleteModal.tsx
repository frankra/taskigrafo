import { useEffect } from 'react';
import { AlertTriangle, CornerLeftUp, Trash2, X } from 'lucide-react';
import type { DeleteSubtreeStrategy, Task } from '../types/task';

interface DeleteModalProps {
  task: Task | null;
  directChildCount: number;
  totalDescendantCount: number;
  onCancel: () => void;
  onConfirm: (taskId: string, strategy: DeleteSubtreeStrategy['mode']) => void;
}

export function DeleteModal({
  task,
  directChildCount,
  totalDescendantCount,
  onCancel,
  onConfirm,
}: DeleteModalProps) {
  useEffect(() => {
    if (!task) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [task, onCancel]);

  if (!task) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-modal-title"
        className="w-full max-w-md rounded-t-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-4 w-4" />
            <h2
              id="delete-modal-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Delete task with subtasks?
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-slate-100">“{task.title}”</span>{' '}
            has{' '}
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {directChildCount}
            </span>{' '}
            direct subtask{directChildCount === 1 ? '' : 's'} ({totalDescendantCount} total nested).
            Choose what to do with them:
          </p>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => onConfirm(task.id, 'promote')}
              className="flex w-full items-start gap-3 rounded-xl border border-slate-200 p-3.5 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 dark:border-slate-700 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/40 cursor-pointer"
            >
              <CornerLeftUp className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Promote subtasks to parent
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Move direct subtasks up one level (or to root) and delete only this task.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onConfirm(task.id, 'cascade')}
              className="flex w-full items-start gap-3 rounded-xl border border-rose-200 p-3.5 text-left transition-colors hover:border-rose-300 hover:bg-rose-50/60 dark:border-rose-900 dark:hover:border-rose-700 dark:hover:bg-rose-950/40 cursor-pointer"
            >
              <Trash2 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div>
                <div className="text-xs font-semibold text-rose-700 dark:text-rose-400">
                  Delete entire subtree ({totalDescendantCount + 1} tasks)
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  Soft-delete this task and all nested subtasks (sync-safe tombstones).
                </div>
              </div>
            </button>
          </div>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
