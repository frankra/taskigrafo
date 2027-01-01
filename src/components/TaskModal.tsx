import { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, User, X } from 'lucide-react';
import { getValidParentOptions, PRIORITY_LABELS } from '../lib/tree';
import type { ListCollaborator, Priority, Task } from '../types/task';

interface TaskModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialTask: Task | null;
  defaultParentId: string | null;
  tasks: Task[];
  collaborators?: ListCollaborator[];
  readOnly?: boolean;
  onClose: () => void;
  onSave: (data: {
    title: string;
    notes: string;
    priority: Priority;
    dueDate: string | null;
    parentId: string | null;
    assigneeEmail: string | null;
  }) => void;
  onRequestDelete?: (task: Task) => void;
}

const PRIORITIES: Priority[] = ['high', 'medium', 'low', 'none'];

const PRIORITY_BTN_STYLES: Record<Priority, { active: string; inactive: string }> = {
  high: {
    active:
      'border-rose-300 bg-rose-50 text-rose-700 ring-2 ring-rose-100 dark:border-rose-700 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-900/40',
    inactive:
      'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
  },
  medium: {
    active:
      'border-amber-300 bg-amber-50 text-amber-800 ring-2 ring-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-900/40',
    inactive:
      'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
  },
  low: {
    active:
      'border-sky-300 bg-sky-50 text-sky-700 ring-2 ring-sky-100 dark:border-sky-700 dark:bg-sky-950/60 dark:text-sky-300 dark:ring-sky-900/40',
    inactive:
      'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
  },
  none: {
    active:
      'border-slate-400 bg-slate-100 text-slate-800 ring-2 ring-slate-200 dark:border-slate-500 dark:bg-slate-700 dark:text-slate-100 dark:ring-slate-600/40',
    inactive:
      'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
  },
};

export function TaskModal({
  isOpen,
  mode,
  initialTask,
  defaultParentId,
  tasks,
  collaborators = [],
  readOnly = false,
  onClose,
  onSave,
  onRequestDelete,
}: TaskModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [priority, setPriority] = useState<Priority>('none');
  const [dueDate, setDueDate] = useState<string>('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [assigneeEmail, setAssigneeEmail] = useState<string>('');
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && initialTask) {
      setTitle(initialTask.title);
      setNotes(initialTask.notes ?? '');
      setPriority(initialTask.priority);
      setDueDate(initialTask.dueDate ?? '');
      setParentId(initialTask.parentId);
      setAssigneeEmail(initialTask.assigneeEmail ?? '');
    } else {
      setTitle('');
      setNotes('');
      setPriority('none');
      setDueDate('');
      setParentId(defaultParentId);
      setAssigneeEmail('');
    }
    window.setTimeout(() => titleRef.current?.focus(), 20);
  }, [isOpen, mode, initialTask, defaultParentId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const parentOptions = useMemo(() => {
    if (!isOpen) return [];
    return getValidParentOptions(mode === 'edit' && initialTask ? initialTask.id : null, tasks);
  }, [isOpen, mode, initialTask, tasks]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !title.trim()) return;
    onSave({
      title: title.trim(),
      notes,
      priority,
      dueDate: dueDate.trim() || null,
      parentId,
      assigneeEmail: assigneeEmail.trim() || null,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 px-3 pt-3 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-modal-title"
        className="custom-scrollbar max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h2 id="task-modal-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {readOnly
              ? 'Task Details (View Only)'
              : mode === 'edit'
                ? 'Edit Task'
                : parentId
                  ? 'New Subtask'
                  : 'New Root Task'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <label
              htmlFor="task-title"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Title <span className="text-rose-500">*</span>
            </label>
            <input
              ref={titleRef}
              id="task-title"
              type="text"
              required
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Design interactive tree layout"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40"
            />
          </div>

          <div>
            <label
              htmlFor="task-notes"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Notes
            </label>
            <textarea
              id="task-notes"
              rows={3}
              maxLength={10000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context, links, or details..."
              className="w-full resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Priority
            </span>
            <div className="grid grid-cols-4 gap-2">
              {PRIORITIES.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                    priority === p
                      ? PRIORITY_BTN_STYLES[p].active
                      : PRIORITY_BTN_STYLES[p].inactive
                  }`}
                >
                  {PRIORITY_LABELS[p]}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="task-due-date"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Due Date
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="task-due-date"
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:[color-scheme:dark] dark:focus:ring-indigo-900/40"
                />
                {dueDate && (
                  <button
                    type="button"
                    onClick={() => setDueDate('')}
                    aria-label="Clear due date"
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div>
              <label
                htmlFor="task-parent"
                className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Parent Task
              </label>
              <select
                id="task-parent"
                value={parentId ?? ''}
                onChange={(e) => setParentId(e.target.value || null)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-indigo-900/40"
              >
                <option value="">(Root level)</option>
                {parentOptions.map(({ task, depth }) => (
                  <option key={task.id} value={task.id}>
                    {'\u00A0\u00A0'.repeat(Math.min(depth, 6))}
                    {depth > 0 ? '└ ' : ''}
                    {task.title.length > 36 ? `${task.title.slice(0, 36)}…` : task.title}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional Assignee (shown on shared lists with collaborators) */}
          {collaborators.length > 0 && (
            <div>
              <label
                htmlFor="task-assignee"
                className="mb-1 flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <User className="h-3.5 w-3.5 text-slate-400" />
                Assignee
              </label>
              <select
                id="task-assignee"
                disabled={readOnly}
                value={assigneeEmail}
                onChange={(e) => setAssigneeEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus:ring-indigo-900/40"
              >
                <option value="">Unassigned</option>
                {collaborators.map((c) => (
                  <option key={c.email} value={c.email}>
                    {c.name ? `${c.name} (${c.email})` : c.email}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
            {!readOnly && mode === 'edit' && initialTask && onRequestDelete ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestDelete(initialTask);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                {readOnly ? 'Close' : 'Cancel'}
              </button>
              {!readOnly && (
                <button
                  type="submit"
                  disabled={!title.trim()}
                  className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-40 dark:bg-indigo-600 dark:hover:bg-indigo-500 cursor-pointer"
                >
                  {mode === 'edit' ? 'Save Changes' : 'Create Task'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
