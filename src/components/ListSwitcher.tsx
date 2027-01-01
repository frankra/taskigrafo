import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Eye,
  FolderKanban,
  FolderPlus,
  Pencil,
  Plus,
  Users,
} from 'lucide-react';
import type { TaskList } from '../types/task';

interface ListSwitcherProps {
  lists: TaskList[];
  activeListId: string;
  listTaskCounts: Map<string, number>;
  hasAnyUnreadUpdates: boolean;
  isDriveConfigured: boolean;
  onSelectList: (listId: string) => void;
  onOpenCreateList: () => void;
  onOpenEditList: (list: TaskList) => void;
  onJoinSharedList: () => void;
  compact?: boolean;
}

export function ListSwitcher({
  lists,
  activeListId,
  listTaskCounts,
  hasAnyUnreadUpdates,
  isDriveConfigured,
  onSelectList,
  onOpenCreateList,
  onOpenEditList,
  onJoinSharedList,
  compact = false,
}: ListSwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeList = lists.find((l) => l.id === activeListId) ?? lists[0];
  const isActiveShared =
    activeList?.syncMode === 'shared-drive' || (activeList?.sharedWith?.length ?? 0) > 0;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Active list: ${activeList?.name ?? 'Personal'}${hasAnyUnreadUpdates ? ' (other lists have updates)' : ''}`}
        title={
          hasAnyUnreadUpdates
            ? `${activeList?.name ?? 'Personal'} · Another list has new updates`
            : `Switch task list (${activeList?.name ?? 'Personal'})`
        }
        className={`relative inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 focus:border-indigo-400 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 cursor-pointer ${
          compact ? 'max-w-[132px]' : 'max-w-[160px]'
        }`}
      >
        {isActiveShared ? (
          <Users className="h-3.5 w-3.5 shrink-0 text-indigo-500 dark:text-indigo-400" />
        ) : (
          <FolderKanban className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
        )}
        <span className="truncate">{activeList?.name ?? 'Personal'}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />

        {/* Unread updates dot when any inactive list received background sync changes */}
        {hasAnyUnreadUpdates && (
          <span
            aria-label="Other lists have unread updates"
            className="absolute -top-1 -right-1 flex h-2.5 w-2.5"
          >
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-indigo-600 ring-2 ring-white dark:bg-indigo-400 dark:ring-slate-900" />
          </span>
        )}
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Task lists"
          className="absolute top-full left-0 z-50 mt-1.5 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="max-h-64 overflow-y-auto py-1 custom-scrollbar">
            {lists.map((list) => {
              const isSelected = list.id === activeListId;
              const isShared =
                list.syncMode === 'shared-drive' || (list.sharedWith?.length ?? 0) > 0;
              const count = listTaskCounts.get(list.id) ?? 0;

              return (
                <div
                  key={list.id}
                  className={`group flex items-center gap-1.5 px-2 py-1 transition-colors ${
                    isSelected
                      ? 'bg-indigo-50/70 dark:bg-indigo-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onSelectList(list.id);
                      setOpen(false);
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-xs cursor-pointer"
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                      {isSelected ? (
                        <Check className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                      ) : list.hasUnreadUpdates ? (
                        <span
                          title="New updates synced in background"
                          className="h-2 w-2 rounded-full bg-indigo-600 dark:bg-indigo-400"
                        />
                      ) : null}
                    </span>

                    <span
                      className={`min-w-0 flex-1 truncate ${
                        isSelected
                          ? 'font-semibold text-indigo-900 dark:text-indigo-200'
                          : list.hasUnreadUpdates
                            ? 'font-semibold text-slate-900 dark:text-slate-100'
                            : 'font-medium text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {list.name}
                    </span>

                    {list.role === 'reader' && (
                      <Eye
                        className="h-3 w-3 shrink-0 text-slate-400"
                        aria-label="View-only list"
                      />
                    )}

                    {isShared && (
                      <Users
                        className="h-3 w-3 shrink-0 text-indigo-500 dark:text-indigo-400"
                        aria-label="Shared list"
                      />
                    )}

                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      {count}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpen(false);
                      onOpenEditList(list);
                    }}
                    title={`Manage “${list.name}”`}
                    aria-label={`Manage ${list.name}`}
                    className="rounded-md p-1.5 text-slate-400 opacity-75 transition-opacity hover:bg-slate-200/70 hover:text-slate-700 sm:opacity-0 sm:group-hover:opacity-100 dark:hover:bg-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Footer: Add list + Join shared list */}
          <div className="space-y-0.5 border-t border-slate-100 p-1 dark:border-slate-800">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenCreateList();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-indigo-600 transition-colors hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/50 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Add list</span>
            </button>
            {isDriveConfigured && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onJoinSharedList();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                <span>Join shared list…</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
