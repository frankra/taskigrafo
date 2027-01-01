import { GitFork, ListTree, Plus, Search, Settings, X } from 'lucide-react';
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
  totalTasks,
  overdueCount,
}: HeaderProps) {
  return (
    <header className="relative z-20 border-b border-slate-200/80 bg-white/95 px-3 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 sm:px-5 sm:py-2.5">
      {/* Mobile Header (< sm): Row 1 [icon | toggle | sync-icon + settings], Row 2 [filter] */}
      <div className="flex flex-col gap-2 sm:hidden">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {/* Left: Just the app icon */}
          <div className="flex items-center">
            <img src="./icon.svg" alt="Taskigrafo" className="h-7 w-7 rounded-lg shadow-xs" />
          </div>

          {/* Center: Graph / List toggle */}
          <div
            role="tablist"
            aria-label="Task view mode"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800"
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

        {/* Row 2: Compact Lists dropdown + Filter tasks input */}
        <div className="flex items-center gap-2">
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
          <div className="relative min-w-0 flex-1">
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
              className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white shadow-xs transition-colors hover:bg-slate-800 active:bg-slate-950 dark:bg-indigo-600 dark:hover:bg-indigo-500 cursor-pointer"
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
