import { useEffect, useRef, useState } from 'react';
import { GitFork, ListTree, Plus, Redo2, Search, Settings, Undo2, X } from 'lucide-react';
import type { SyncStatusKind, TaskList, ViewMode } from '../types/task';
import { ListSwitcher } from './ListSwitcher';
import { SyncBadge } from './SyncBadge';

interface HeaderProps {
  lists: TaskList[];
  activeListId: string;
  listTaskCounts: Map<string, number>;
  hasAnyUnreadListUpdates: boolean;
  isDriveConfigured: boolean;
  isActiveListReadOnly: boolean;
  onSelectList: (listId: string) => void;
  onOpenCreateList: () => void;
  onOpenEditList: (list: TaskList) => void;
  onJoinSharedList: () => void;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  syncStatus: SyncStatusKind;
  tokenMinutesLeft: number | null;
  hasUnsyncedChanges: boolean;
  connectedEmail: string | null;
  connectedName: string | null;
  connectedPicture: string | null;
  onSyncBadgeClick: () => void;
  onOpenSettings: () => void;
  onAddRootTask: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  totalTasks: number;
  overdueCount: number;
}

const SEARCH_INPUT_CLASS =
  'w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pr-7 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-indigo-500 dark:focus:bg-slate-900 dark:focus:ring-indigo-900/40';

export function Header({
  lists,
  activeListId,
  listTaskCounts,
  hasAnyUnreadListUpdates,
  isDriveConfigured,
  isActiveListReadOnly,
  onSelectList,
  onOpenCreateList,
  onOpenEditList,
  onJoinSharedList,
  viewMode,
  onViewModeChange,
  searchQuery,
  onSearchChange,
  syncStatus,
  tokenMinutesLeft,
  hasUnsyncedChanges,
  connectedEmail,
  connectedName,
  connectedPicture,
  onSyncBadgeClick,
  onOpenSettings,
  onAddRootTask,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  totalTasks,
  overdueCount,
}: HeaderProps) {
  const [mobileSearchExpanded, setMobileSearchExpanded] = useState(false);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (mobileSearchExpanded) {
      window.setTimeout(() => mobileSearchInputRef.current?.focus(), 10);
    }
  }, [mobileSearchExpanded]);

  return (
    <header className="relative z-20 border-b border-slate-200/80 bg-white px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 dark:border-slate-800 dark:bg-slate-900 sm:px-5 sm:py-2.5">
      {/* Mobile Header (< sm): Row 1 [icon + name | toggle (dead center) | sync-icon + settings], Row 2 [list + search + undo/redo] */}
      <div className="flex flex-col gap-2 sm:hidden">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
          {/* Left: App icon + Taskigrafo name */}
          <div className="flex min-w-0 items-center gap-1.5">
            <img
              src="./icon.svg"
              alt="Taskigrafo"
              className="h-6 w-6 shrink-0 rounded-md shadow-xs"
            />
            <span className="truncate text-xs font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Taskigrafo
            </span>
          </div>

          {/* Center: Graph / List toggle */}
          <div
            role="tablist"
            aria-label="Task view mode"
            className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'graph'}
              onClick={() => onViewModeChange('graph')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
                viewMode === 'graph'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <GitFork className="h-3.5 w-3.5" />
              <span>Graph</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <ListTree className="h-3.5 w-3.5" />
              <span>List</span>
            </button>
          </div>

          {/* Right: Fixed icon-only SyncBadge + Settings cogwheel */}
          <div className="flex items-center justify-end gap-1.5">
            <SyncBadge
              status={syncStatus}
              minutesLeft={tokenMinutesLeft}
              hasUnsyncedChanges={hasUnsyncedChanges}
              userEmail={connectedEmail}
              userName={connectedName}
              userPicture={connectedPicture}
              compact
              showHoverCard={false}
              onClick={onSyncBadgeClick}
            />
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Open settings"
              title="Settings & Sync"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white cursor-pointer"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Row 2: Compact Lists dropdown + expandable Search + Undo/Redo */}
        <div className="flex items-center gap-1.5">
          <ListSwitcher
            lists={lists}
            activeListId={activeListId}
            listTaskCounts={listTaskCounts}
            hasAnyUnreadUpdates={hasAnyUnreadListUpdates}
            isDriveConfigured={isDriveConfigured}
            onSelectList={onSelectList}
            onOpenCreateList={onOpenCreateList}
            onOpenEditList={onOpenEditList}
            onJoinSharedList={onJoinSharedList}
            compact
          />

          {mobileSearchExpanded ? (
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-indigo-500 dark:text-indigo-400" />
              <input
                ref={mobileSearchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onBlur={() => setMobileSearchExpanded(false)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') {
                    e.currentTarget.blur();
                  }
                }}
                placeholder="Filter tasks..."
                aria-label="Filter tasks"
                className={SEARCH_INPUT_CLASS}
              />
              {searchQuery && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : (
            <div className="ml-auto flex min-w-0 items-center gap-1.5">
              <div className="flex min-w-0 items-center">
                <button
                  type="button"
                  onClick={() => setMobileSearchExpanded(true)}
                  aria-label={searchQuery ? `Filter active: ${searchQuery}` : 'Filter tasks'}
                  title="Filter tasks"
                  className={`inline-flex h-8 max-w-[120px] items-center gap-1.5 rounded-lg border px-2 text-xs font-medium transition-colors cursor-pointer ${
                    searchQuery
                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                      : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  }`}
                >
                  <Search className="h-3.5 w-3.5 shrink-0" />
                  {searchQuery && <span className="truncate text-[11px]">{searchQuery}</span>}
                </button>
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => onSearchChange('')}
                    aria-label="Clear search filter"
                    title="Clear search"
                    className="ml-1 inline-flex h-8 w-7 shrink-0 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50/70 text-indigo-600 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo"
                title="Undo"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white cursor-pointer disabled:cursor-default"
              >
                <Undo2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo"
                title="Redo"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white cursor-pointer disabled:cursor-default"
              >
                <Redo2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Desktop Header (sm+): 3-column grid so [Filter + Graph/List] is mathematically dead center */}
      <div className="hidden grid-cols-[1fr_auto_1fr] items-center gap-3 sm:grid">
        {/* Left: Brand + quick count */}
        <div className="flex min-w-0 items-center gap-2.5">
          <img src="./icon.svg" alt="Taskigrafo" className="h-8 w-8 shrink-0 rounded-lg shadow-sm" />
          <div className="min-w-0 leading-tight">
            <h1 className="truncate text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Taskigrafo
            </h1>
            <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {totalTasks} {totalTasks === 1 ? 'task' : 'tasks'}
              {overdueCount > 0 && (
                <span className="ml-1.5 font-medium text-rose-600 dark:text-rose-400">
                  · {overdueCount} overdue
                </span>
              )}
            </p>
          </div>
        </div>

        {/* Dead Center: Lists dropdown + Filter input + Graph / List toggle */}
        <div className="flex items-center justify-center gap-2">
          <ListSwitcher
            lists={lists}
            activeListId={activeListId}
            listTaskCounts={listTaskCounts}
            hasAnyUnreadUpdates={hasAnyUnreadListUpdates}
            isDriveConfigured={isDriveConfigured}
            onSelectList={onSelectList}
            onOpenCreateList={onOpenCreateList}
            onOpenEditList={onOpenEditList}
            onJoinSharedList={onJoinSharedList}
          />

          <div className="relative w-40 md:w-48 lg:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Filter tasks..."
              aria-label="Filter tasks"
              className={SEARCH_INPUT_CLASS}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Task view mode"
            className="inline-flex shrink-0 items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'graph'}
              onClick={() => onViewModeChange('graph')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all cursor-pointer ${
                viewMode === 'graph'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <GitFork className="h-3.5 w-3.5" />
              <span>Graph</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'list'}
              onClick={() => onViewModeChange('list')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
              }`}
            >
              <ListTree className="h-3.5 w-3.5" />
              <span>List</span>
            </button>
          </div>
        </div>

        {/* Right: Fixed-width SyncBadge + Settings + New Task (theme toggle lives in Settings) */}
        <div className="flex items-center justify-end gap-2">
          <SyncBadge
            status={syncStatus}
            minutesLeft={tokenMinutesLeft}
            hasUnsyncedChanges={hasUnsyncedChanges}
            userEmail={connectedEmail}
            userName={connectedName}
            userPicture={connectedPicture}
            onClick={onSyncBadgeClick}
          />

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Settings & Sync"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white cursor-pointer"
          >
            <Settings className="h-4 w-4" />
          </button>

          {!isActiveListReadOnly && (
            <button
              type="button"
              onClick={onAddRootTask}
              className="btn-primary inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-medium shadow-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">New Task</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
