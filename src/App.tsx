import { useEffect, useMemo, useState } from 'react';
import { Eye, Plus, X } from 'lucide-react';
import { DeleteModal } from './components/DeleteModal';
import { GraphView } from './components/GraphView';
import { Header } from './components/Header';
import { ListModal } from './components/ListModal';
import { ListView } from './components/ListView';
import { SettingsModal } from './components/SettingsModal';
import { SyncSessionModal } from './components/SyncSessionModal';
import { TaskModal } from './components/TaskModal';
import { useTaskStore } from './hooks/useTaskStore';
import { trackEvent } from './lib/telemetry';
import { getSubtreeStats, getVisibleTaskIdsForSearch } from './lib/tree';
import type { DeleteSubtreeStrategy, Priority, Task, TaskList } from './types/task';

export function App() {
  const store = useTaskStore();

  const [taskModal, setTaskModal] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    task: Task | null;
    defaultParentId: string | null;
    initialFocus: 'title' | 'notes';
  }>({ open: false, mode: 'create', task: null, defaultParentId: null, initialFocus: 'title' });

  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncSessionOpen, setSyncSessionOpen] = useState(false);
  const [focusQuickAddSignal, setFocusQuickAddSignal] = useState(0);
  const [graphFocusRequest, setGraphFocusRequest] = useState<{
    id: string | null;
    seq: number;
  } | null>(null);
  const [listModal, setListModal] = useState<{
    open: boolean;
    mode: 'create' | 'edit';
    list: TaskList | null;
  }>({ open: false, mode: 'create', list: null });

  const visibleActiveTaskIds = useMemo(
    () => getVisibleTaskIdsForSearch(store.activeTasks, store.searchQuery),
    [store.activeTasks, store.searchQuery],
  );

  const visibleArchivedTaskIds = useMemo(
    () => getVisibleTaskIdsForSearch(store.archivedTasks, store.searchQuery),
    [store.archivedTasks, store.searchQuery],
  );

  const deleteStats = useMemo(() => {
    if (!deleteTarget) return { directCount: 0, totalCount: 0 };
    return getSubtreeStats(deleteTarget.id, store.childrenMap);
  }, [deleteTarget, store.childrenMap]);

  const hasModalOpen =
    taskModal.open || settingsOpen || syncSessionOpen || listModal.open || deleteTarget !== null;

  // Track PWA install events and standalone installed launches once per session
  useEffect(() => {
    const onAppInstalled = () => {
      trackEvent('pwa/installed');
    };
    window.addEventListener('appinstalled', onAppInstalled);

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (isStandalone) {
      trackEvent('pwa/launch-standalone', { retryOnLoad: true });
    }

    return () => window.removeEventListener('appinstalled', onAppInstalled);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModalOpen || store.isActiveListReadOnly) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();

      // New task: plain 'N' (works everywhere) + best-effort Ctrl/Cmd+N (installed PWAs)
      if (key === 'n' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        if (store.settings.viewMode === 'list') {
          setFocusQuickAddSignal((prev) => prev + 1);
        } else {
          setTaskModal({
            open: true,
            mode: 'create',
            task: null,
            defaultParentId: null,
            initialFocus: 'title',
          });
        }
        return;
      }

      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;

      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void store.undo();
      } else if ((key === 'y' && !e.shiftKey) || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        void store.redo();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasModalOpen, store]);

  const openCreateModal = (parentId: string | null) => {
    setTaskModal({
      open: true,
      mode: 'create',
      task: null,
      defaultParentId: parentId,
      initialFocus: 'title',
    });
  };

  const openEditModal = (task: Task, initialFocus: 'title' | 'notes' = 'title') => {
    setTaskModal({
      open: true,
      mode: 'edit',
      task,
      defaultParentId: task.parentId,
      initialFocus,
    });
  };

  const handleSaveTaskModal = (data: {
    title: string;
    notes: string;
    priority: Priority;
    dueDate: string | null;
    parentId: string | null;
    assigneeEmail: string | null;
  }) => {
    if (taskModal.mode === 'edit' && taskModal.task) {
      void store.updateTask(taskModal.task.id, data);
    } else {
      void store.createTask(data).then(() => {
        if (store.settings.viewMode === 'graph') {
          setGraphFocusRequest((prev) => ({
            id: data.parentId,
            seq: (prev?.seq ?? 0) + 1,
          }));
        }
      });
    }
  };

  const handleRequestDelete = (task: Task) => {
    const stats = getSubtreeStats(task.id, store.childrenMap);
    if (stats.directCount === 0) {
      void store.deleteTaskWithStrategy(task.id, 'cascade');
    } else {
      setDeleteTarget(task);
    }
  };

  const handleConfirmDelete = (taskId: string, strategy: DeleteSubtreeStrategy['mode']) => {
    setDeleteTarget(null);
    void store.deleteTaskWithStrategy(taskId, strategy);
  };

  /**
   * Badge click behavior (per spec 4e.viii):
   * - local / expired / expiring / error -> open connection / refresh dialog
   * - connected / network-error -> trigger manual sync immediately
   * - syncing -> no-op
   */
  const handleSyncBadgeClick = () => {
    const status = store.syncStatus;
    if (status === 'syncing') return;
    if (status === 'connected' || status === 'network-error') {
      void store.runDriveSync();
      return;
    }
    setSyncSessionOpen(true);
  };

  if (!store.loaded) {
    return (
      <div className="flex h-full items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500 dark:text-slate-400">
          <img src="./icon.svg" alt="Taskigrafo" className="h-7 w-7 animate-pulse rounded-lg" />
          Loading Taskigrafo…
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-50 dark:bg-slate-950">
      <Header
        lists={store.lists}
        activeListId={store.activeListId}
        listTaskCounts={store.listTaskCounts}
        hasAnyUnreadListUpdates={store.hasAnyUnreadListUpdates}
        isDriveConfigured={store.isDriveConfigured}
        isActiveListReadOnly={store.isActiveListReadOnly}
        onSelectList={(id) => void store.selectList(id)}
        onOpenCreateList={() => setListModal({ open: true, mode: 'create', list: null })}
        onOpenEditList={(list) => setListModal({ open: true, mode: 'edit', list })}
        onJoinSharedList={() => void store.joinSharedList()}
        viewMode={store.settings.viewMode}
        onViewModeChange={(mode) => void store.setViewMode(mode)}
        searchQuery={store.searchQuery}
        onSearchChange={store.setSearchQuery}
        syncStatus={store.syncStatus}
        tokenMinutesLeft={store.tokenMinutesLeft}
        hasUnsyncedChanges={store.hasUnsyncedChanges}
        connectedEmail={store.syncMeta.connectedEmail}
        connectedName={store.syncMeta.connectedName}
        connectedPicture={store.syncMeta.connectedPicture}
        onSyncBadgeClick={handleSyncBadgeClick}
        onOpenSettings={() => setSettingsOpen(true)}
        onAddRootTask={() => openCreateModal(null)}
        totalTasks={store.metrics.totalLive}
        overdueCount={store.metrics.overdue}
      />

      {store.isActiveListReadOnly && (
        <div className="flex items-center justify-center gap-1.5 border-b border-amber-200 bg-amber-50/90 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300">
          <Eye className="h-3.5 w-3.5 shrink-0" />
          <span>View-only shared list — you can browse updates but cannot edit tasks.</span>
        </div>
      )}

      <main className="relative flex-1 overflow-hidden">
        {store.settings.viewMode === 'graph' ? (
          <GraphView
            key={store.activeListId}
            liveMap={store.liveMap}
            childrenMap={store.activeChildrenMap}
            visualStates={store.visualStates}
            visibleTaskIds={visibleActiveTaskIds}
            fabPosition={store.settings.fabPosition}
            focusTaskRequest={graphFocusRequest}
            collaborators={store.activeList?.collaborators}
            readOnly={store.isActiveListReadOnly}
            onToggleComplete={(id) => void store.toggleTaskCompleted(id)}
            onReparentTask={(id, newParentId) => store.reparentTask(id, newParentId)}
            onAddSubtask={openCreateModal}
            onEditTask={openEditModal}
            onRequestDelete={handleRequestDelete}
          />
        ) : (
          <ListView
            liveMap={store.liveMap}
            childrenMap={store.activeChildrenMap}
            archivedTasks={store.archivedTasks}
            archivedChildrenMap={store.archivedChildrenMap}
            visualStates={store.visualStates}
            collapsedIds={store.collapsedIds}
            visibleTaskIds={visibleActiveTaskIds}
            visibleArchivedTaskIds={visibleArchivedTaskIds}
            reuseArchivedTasks={store.activeListSettings.reuseArchivedTasks}
            focusQuickAddSignal={focusQuickAddSignal}
            collaborators={store.activeList?.collaborators}
            readOnly={store.isActiveListReadOnly}
            onToggleComplete={(id) => void store.toggleTaskCompleted(id)}
            onArchiveTask={(id) => void store.archiveTask(id)}
            onUnarchiveTask={(id) => void store.unarchiveTask(id)}
            onReuseArchivedTask={async (taskId, parentId) => {
              return store.reuseArchivedTask(taskId, { parentId });
            }}
            onToggleCollapse={store.toggleCollapse}
            onReparentTask={(id, newParentId) => store.reparentTask(id, newParentId)}
            onExpandAll={store.expandAll}
            onCollapseAll={store.collapseAllParents}
            onQuickCreate={async (title, parentId) => {
              return store.createTask({
                title,
                priority: 'none',
                dueDate: null,
                parentId,
              });
            }}
            onEditTask={openEditModal}
            onRequestDelete={handleRequestDelete}
          />
        )}
      </main>

      <ListModal
        isOpen={listModal.open}
        mode={listModal.mode}
        initialList={
          listModal.list
            ? (store.lists.find((l) => l.id === listModal.list!.id) ?? listModal.list)
            : null
        }
        canDelete={store.lists.length > 1}
        isDriveConfigured={store.isDriveConfigured}
        onClose={() => setListModal((prev) => ({ ...prev, open: false }))}
        onCreateList={async (input) => {
          await store.createList(input);
        }}
        onRenameList={store.renameList}
        onUpdateListSettings={store.updateListSettings}
        onDeleteList={store.deleteList}
        onShareListWithEmail={store.shareListWithEmail}
        onRemoveCollaborator={store.removeListCollaborator}
      />

      {/* Modals */}
      <TaskModal
        isOpen={taskModal.open}
        mode={taskModal.mode}
        initialTask={taskModal.task}
        defaultParentId={taskModal.defaultParentId}
        initialFocus={taskModal.initialFocus}
        tasks={store.tasks}
        archivedTasks={store.archivedTasks}
        liveMap={store.liveMap}
        reuseArchivedTasks={store.activeListSettings.reuseArchivedTasks}
        collaborators={store.activeList?.collaborators}
        readOnly={store.isActiveListReadOnly}
        onClose={() => setTaskModal((prev) => ({ ...prev, open: false }))}
        onSave={handleSaveTaskModal}
        onReuseArchived={(taskId, data) => {
          void store.reuseArchivedTask(taskId, data).then(() => {
            if (store.settings.viewMode === 'graph') {
              setGraphFocusRequest((prev) => ({
                id: data.parentId,
                seq: (prev?.seq ?? 0) + 1,
              }));
            }
          });
        }}
        onRequestDelete={handleRequestDelete}
      />

      <DeleteModal
        task={deleteTarget}
        directChildCount={deleteStats.directCount}
        totalDescendantCount={deleteStats.totalCount}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={store.settings}
        syncMeta={store.syncMeta}
        syncStatus={store.syncStatus}
        tokenMinutesLeft={store.tokenMinutesLeft}
        hasUnsyncedChanges={store.hasUnsyncedChanges}
        isSyncing={store.isSyncing}
        isDriveConfigured={store.isDriveConfigured}
        isDriveConnected={store.isDriveConnected}
        metrics={store.metrics}
        onSignInDrive={() => void store.signInDrive()}
        onSignOutDrive={() => void store.signOutDrive()}
        onDeleteDriveBackup={() => void store.deleteDriveBackup()}
        onRunSync={() => void store.runDriveSync()}
        onOpenSyncSession={() => {
          setSettingsOpen(false);
          setSyncSessionOpen(true);
        }}
        onToggleAutoSync={() => void store.toggleAutoSync()}
        onSetSyncIntervalSeconds={(sec) => void store.setSyncIntervalSeconds(sec)}
        onSetTheme={(theme) => void store.setTheme(theme)}
        onSetFabPosition={(pos) => void store.setFabPosition(pos)}
        onExportJson={store.exportSnapshotJson}
        onImportJson={store.importSnapshotJson}
        onLoadSampleData={store.loadSampleData}
        onWipeAllTasks={store.wipeAllTasks}
      />

      <SyncSessionModal
        isOpen={syncSessionOpen}
        onClose={() => setSyncSessionOpen(false)}
        status={store.syncStatus}
        minutesLeft={store.tokenMinutesLeft}
        hasUnsyncedChanges={store.hasUnsyncedChanges}
        syncMeta={store.syncMeta}
        autoSyncEnabled={store.settings.autoSyncEnabled}
        syncIntervalSeconds={store.settings.syncIntervalSeconds}
        isSyncing={store.isSyncing}
        isDriveConfigured={store.isDriveConfigured}
        isDriveConnected={store.isDriveConnected}
        onSignIn={store.signInDrive}
        onRefreshSession={store.refreshDriveSession}
        onSyncNow={store.runDriveSync}
        onDisconnect={store.signOutDrive}
      />

      {/* Mobile Floating Action Button (+) — Graph view only (List view has quick-add bar) */}
      {store.settings.viewMode === 'graph' && !store.isActiveListReadOnly && (
        <button
          type="button"
          onClick={() => openCreateModal(null)}
          aria-label="New task"
          title="New task"
          className={`btn-primary fixed bottom-4 z-30 flex h-13 w-13 items-center justify-center rounded-full shadow-lg transition-transform active:scale-95 sm:hidden ${
            store.settings.fabPosition === 'left' ? 'left-4' : 'right-4'
          }`}
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      {/* Toast stack (bottom-center on mobile for thumb access, top-right on desktop) */}
      {store.toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:top-16 sm:right-4 sm:bottom-auto sm:items-end"
        >
          {store.toasts.map((toast) => {
            const toneClasses =
              toast.tone === 'success'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/90 dark:text-emerald-200'
                : toast.tone === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/90 dark:text-amber-200'
                  : toast.tone === 'error'
                    ? 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/90 dark:text-rose-200'
                    : 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';

            return (
              <div
                key={toast.id}
                className={`pointer-events-auto flex w-full max-w-sm items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg sm:w-auto sm:py-2 ${toneClasses}`}
              >
                <span>{toast.message}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {toast.action && (
                    <button
                      type="button"
                      onClick={toast.action.onClick}
                      className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 dark:bg-indigo-500 dark:hover:bg-indigo-400 cursor-pointer"
                    >
                      {toast.action.label}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => store.dismissToast(toast.id)}
                    aria-label="Dismiss notification"
                    className="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
export default App;
