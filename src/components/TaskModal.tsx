import { useEffect, useMemo, useRef, useState } from 'react';
import { ArchiveRestore, Eye, History, Maximize2, Minimize2, Trash2, User, X } from 'lucide-react';
import {
  findArchivedTaskSuggestions,
  getValidParentOptions,
  PRIORITY_LABELS,
} from '../lib/tree';
import type { ListCollaborator, Priority, Task } from '../types/task';
import { ArchivedTaskSuggestions } from './ArchivedTaskSuggestions';
import { NotesPreviewModal } from './NotesPreviewModal';

function shouldDefaultExpandNotes(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.split(/\r\n?|\n/).length > 3) return true;
  return trimmed.length > 160;
}

interface TaskModalSaveData {
  title: string;
  notes: string;
  priority: Priority;
  dueDate: string | null;
  parentId: string | null;
  assigneeEmail: string | null;
}

interface TaskModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialTask: Task | null;
  defaultParentId: string | null;
  initialFocus?: 'title' | 'notes';
  tasks: Task[];
  archivedTasks?: Task[];
  liveMap?: Map<string, Task>;
  reuseArchivedTasks?: boolean;
  collaborators?: ListCollaborator[];
  readOnly?: boolean;
  onClose: () => void;
  onSave: (data: TaskModalSaveData) => void;
  onReuseArchived?: (taskId: string, data: TaskModalSaveData) => void;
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
  initialFocus = 'title',
  tasks,
  archivedTasks = [],
  liveMap,
  reuseArchivedTasks = false,
  collaborators = [],
  readOnly = false,
  onClose,
  onSave,
  onReuseArchived,
  onRequestDelete,
}: TaskModalProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [notesExpanded, setNotesExpanded] = useState(false);
  const [notesPreviewOpen, setNotesPreviewOpen] = useState(false);
  const [priority, setPriority] = useState<Priority>('none');
  const [dueDate, setDueDate] = useState<string>('');
  const [parentId, setParentId] = useState<string | null>(null);
  const [assigneeEmail, setAssigneeEmail] = useState<string>('');
  const [reusingTask, setReusingTask] = useState<Task | null>(null);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const titleRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);
  const suggestionsVisibleRef = useRef(false);

  const fallbackLiveMap = useMemo(() => {
    if (liveMap) return liveMap;
    const map = new Map<string, Task>();
    for (const t of tasks) {
      if (t.deletedAt === null) map.set(t.id, t);
    }
    return map;
  }, [liveMap, tasks]);

  useEffect(() => {
    if (!isOpen) return;
    setReusingTask(null);
    setSuggestionsDismissed(false);
    setHighlightedIdx(-1);
    setNotesPreviewOpen(false);
    if (mode === 'edit' && initialTask) {
      const initialNotes = initialTask.notes ?? '';
      setTitle(initialTask.title);
      setNotes(initialNotes);
      setNotesExpanded(shouldDefaultExpandNotes(initialNotes));
      setPriority(initialTask.priority);
      setDueDate(initialTask.dueDate ?? '');
      setParentId(initialTask.parentId);
      setAssigneeEmail(initialTask.assigneeEmail ?? '');
    } else {
      setTitle('');
      setNotes('');
      setNotesExpanded(false);
      setPriority('none');
      setDueDate('');
      setParentId(defaultParentId);
      setAssigneeEmail('');
    }
    window.setTimeout(() => {
      if (mode === 'edit' && initialFocus === 'notes' && notesRef.current) {
        notesRef.current.focus();
        const len = notesRef.current.value.length;
        notesRef.current.setSelectionRange(len, len);
      } else {
        titleRef.current?.focus();
      }
    }, 20);
  }, [isOpen, mode, initialTask, defaultParentId, initialFocus]);

  const archivedSuggestions = useMemo(() => {
    if (
      !isOpen ||
      readOnly ||
      mode !== 'create' ||
      !reuseArchivedTasks ||
      reusingTask !== null ||
      suggestionsDismissed
    ) {
      return [];
    }
    return findArchivedTaskSuggestions(archivedTasks, title, 6);
  }, [
    archivedTasks,
    isOpen,
    mode,
    readOnly,
    reuseArchivedTasks,
    reusingTask,
    suggestionsDismissed,
    title,
  ]);

  suggestionsVisibleRef.current = archivedSuggestions.length > 0;

  useEffect(() => {
    setHighlightedIdx(-1);
  }, [title, archivedSuggestions.length]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (suggestionsVisibleRef.current) {
          setSuggestionsDismissed(true);
          setHighlightedIdx(-1);
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const parentOptions = useMemo(() => {
    if (!isOpen) return [];
    return getValidParentOptions(mode === 'edit' && initialTask ? initialTask.id : null, tasks);
  }, [isOpen, mode, initialTask, tasks]);

  if (!isOpen) return null;

  const handleSelectSuggestion = (archived: Task) => {
    const archivedNotes = archived.notes ?? '';
    setReusingTask(archived);
    setTitle(archived.title);
    setNotes(archivedNotes);
    setNotesExpanded(shouldDefaultExpandNotes(archivedNotes));
    setPriority(archived.priority);
    setDueDate('');
    setAssigneeEmail(archived.assigneeEmail ?? '');
    setSuggestionsDismissed(true);
    setHighlightedIdx(-1);
    window.setTimeout(() => titleRef.current?.focus(), 10);
  };

  const handleTitleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (archivedSuggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev + 1) % archivedSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => (prev <= 0 ? archivedSuggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && highlightedIdx >= 0 && highlightedIdx < archivedSuggestions.length) {
      e.preventDefault();
      handleSelectSuggestion(archivedSuggestions[highlightedIdx]);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !title.trim()) return;
    const payload: TaskModalSaveData = {
      title: title.trim(),
      notes,
      priority,
      dueDate: dueDate.trim() || null,
      parentId,
      assigneeEmail: assigneeEmail.trim() || null,
    };
    if (mode === 'create' && reusingTask && onReuseArchived) {
      onReuseArchived(reusingTask.id, payload);
    } else {
      onSave(payload);
    }
    onClose();
  };

  const editOpenCount = initialTask?.openCount ?? 1;
  const editClosedCount =
    initialTask?.closedCount ?? (initialTask?.archivedAt != null ? 1 : 0);
  const editLastClosedAt = initialTask?.lastClosedAt ?? initialTask?.archivedAt ?? null;
  const showEditHistory =
    mode === 'edit' &&
    initialTask !== null &&
    (editClosedCount > 0 || editOpenCount > 1 || editLastClosedAt !== null);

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
        className={`custom-scrollbar flex max-h-[92dvh] w-full flex-col overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl transition-[max-width,height] duration-150 dark:border-slate-700 dark:bg-slate-900 ${
          notesExpanded ? 'h-[88dvh] max-w-4xl sm:h-[86dvh]' : 'max-w-md'
        }`}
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

        <form
          onSubmit={handleSubmit}
          className={`space-y-4 p-5 ${notesExpanded ? 'flex min-h-0 flex-1 flex-col' : ''}`}
        >
          <div className="relative">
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
              autoComplete="off"
              maxLength={300}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setSuggestionsDismissed(false);
              }}
              onKeyDown={handleTitleKeyDown}
              placeholder="e.g., Design interactive tree layout"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40"
            />
            <ArchivedTaskSuggestions
              suggestions={archivedSuggestions}
              liveMap={fallbackLiveMap}
              activeIndex={highlightedIdx}
              onHoverIndex={setHighlightedIdx}
              onSelect={handleSelectSuggestion}
            />
            {reusingTask && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] text-indigo-800 dark:border-indigo-800/80 dark:bg-indigo-950/50 dark:text-indigo-200">
                <span className="flex min-w-0 items-center gap-1.5">
                  <ArchiveRestore className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    Reopening archived task (opened {reusingTask.openCount ?? 1}× · closed{' '}
                    {reusingTask.closedCount ?? (reusingTask.archivedAt != null ? 1 : 0)}×)
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setReusingTask(null);
                    setSuggestionsDismissed(true);
                  }}
                  className="shrink-0 font-medium text-indigo-700 underline hover:text-indigo-900 dark:text-indigo-300 dark:hover:text-indigo-100 cursor-pointer"
                >
                  Create new instead
                </button>
              </div>
            )}
          </div>

          <div className={notesExpanded ? 'flex min-h-0 flex-1 flex-col' : ''}>
            <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
              <label
                htmlFor="task-notes"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Notes
              </label>
              <div className="flex items-center gap-1">
                {notes.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNotesPreviewOpen(true)}
                    title="Preview rendered Markdown notes"
                    className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <Eye className="h-3 w-3" />
                    <span>Preview</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setNotesExpanded((prev) => !prev);
                    window.setTimeout(() => notesRef.current?.focus(), 20);
                  }}
                  aria-expanded={notesExpanded}
                  title={notesExpanded ? 'Shrink notes editor' : 'Enlarge notes editor'}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                >
                  {notesExpanded ? (
                    <>
                      <Minimize2 className="h-3 w-3" />
                      <span>Shrink</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3 w-3" />
                      <span>Enlarge</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <textarea
              ref={notesRef}
              id="task-notes"
              rows={notesExpanded ? 14 : 3}
              maxLength={10000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional context, Markdown links, or images..."
              className={`w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40 ${
                notesExpanded ? 'min-h-[280px] flex-1' : ''
              }`}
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

          {showEditHistory && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-slate-50 px-3 py-1.5 text-[11px] text-slate-500 dark:bg-slate-950/60 dark:text-slate-400">
              <History className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span>
                Opened {editOpenCount}× · Closed {editClosedCount}×
              </span>
              {editLastClosedAt && (
                <span>
                  · Last closed{' '}
                  {new Date(editLastClosedAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    year:
                      new Date(editLastClosedAt).getFullYear() !== new Date().getFullYear()
                        ? 'numeric'
                        : undefined,
                  })}
                </span>
              )}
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
                  {mode === 'edit'
                    ? 'Save Changes'
                    : reusingTask
                      ? 'Reopen Task'
                      : 'Create Task'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>

      <NotesPreviewModal
        isOpen={notesPreviewOpen}
        title={title.trim() || 'Notes Preview'}
        notes={notes}
        onClose={() => setNotesPreviewOpen(false)}
      />
    </div>
  );
}
