import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Plus } from 'lucide-react';
import { BugReportModal } from './components/BugReportModal';
import { DeleteModal } from './components/DeleteModal';
import { GraphView } from './components/GraphView';
import { Header } from './components/Header';
import { ListModal } from './components/ListModal';
import { ListView } from './components/ListView';
import { SettingsModal } from './components/SettingsModal';
import { SyncSessionModal } from './components/SyncSessionModal';
import { TaskModal } from './components/TaskModal';
import { ToastStack } from './components/ToastStack';
import { useTaskStore } from './hooks/useTaskStore';
import type { BugReportContext } from './lib/bugReport';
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
  const [bugReport, setBugReport] = useState<{ open: boolean; context: BugReportContext }>({
    open: false,
    context: { trigger: 'settings' },
  });
  const lastShakeAtRef = useRef(0);
  const firstSpikeAtRef = useRef(0);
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
    taskModal.open ||
    settingsOpen ||
    syncSessionOpen ||
    listModal.open ||
    deleteTarget !== null ||
    bugReport.open;

  // Defer background auto-sync while any dialog is open so typing & focus are never disrupted
  useEffect(() => {
    store.setAutoSyncDeferred(hasModalOpen);
  }, [hasModalOpen, store.setAutoSyncDeferred]);

  const buildCurrentBugContext = useCallback(
    (trigger: BugReportContext['trigger']): BugReportContext => {
      const openModal = taskModal.open
        ? 'task'
        : listModal.open
          ? 'list'
          : syncSessionOpen
            ? 'sync'
            : deleteTarget !== null
              ? 'delete'
              : settingsOpen
                ? 'settings'
                : null;
      return {
        trigger,
        viewMode: store.settings.viewMode,
        openModal,
        theme: store.settings.theme,
        syncStatus: store.syncStatus,
        listSyncMode: store.activeList?.syncMode,
        listRole: store.activeList?.role,
        searchActive: store.searchQuery.trim().length > 0,
      };
    },
    [
      deleteTarget,
      listModal.open,
      settingsOpen,
      store.activeList?.role,
      store.activeList?.syncMode,
      store.searchQuery,
      store.settings.theme,
      store.settings.viewMode,
      store.syncStatus,
      syncSessionOpen,
      taskModal.open,
    ],
  );

  // Shake-to-report-bug listener (opt-in via Settings -> General)
  useEffect(() => {
    if (!store.settings.shakeToReportBug || typeof window === 'undefined') return;
    if (!('DeviceMotionEvent' in window)) return;

    const SHAKE_THRESHOLD = 22; // m/s^2 total acceleration including gravity
    const DOUBLE_SPIKE_WINDOW_MS = 650;
    const COOLDOWN_MS = 3000;

    const onDeviceMotion = (e: DeviceMotionEvent) => {
      if (bugReport.open) return;
      const acc = e.accelerationIncludingGravity ?? e.acceleration;
      if (!acc) return;
      const x = acc.x ?? 0;
      const y = acc.y ?? 0;
      const z = acc.z ?? 0;
      const magnitude = Math.sqrt(x * x + y * y + z * z);
      if (magnitude < SHAKE_THRESHOLD) return;

      const now = Date.now();
      if (now - lastShakeAtRef.current < COOLDOWN_MS) return;

      if (now - firstSpikeAtRef.current <= DOUBLE_SPIKE_WINDOW_MS && now - firstSpikeAtRef.current > 80) {
        firstSpikeAtRef.current = 0;
        lastShakeAtRef.current = now;
        setBugReport({ open: true, context: buildCurrentBugContext('shake') });
      } else {
        firstSpikeAtRef.current = now;
      }
    };

    window.addEventListener('devicemotion', onDeviceMotion);
    return () => window.removeEventListener('devicemotion', onDeviceMotion);
  }, [bugReport.open, buildCurrentBugContext, store.settings.shakeToReportBug]);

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
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        onUndo={() => void store.undo()}
        onRedo={() => void store.redo()}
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
            canUndo={store.canUndo}
            canRedo={store.canRedo}
            onUndo={() => void store.undo()}
            onRedo={() => void store.redo()}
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
            onReorderTask={(id, newParentId, orderedGroupIds) =>
              store.reorderTask(id, newParentId, orderedGroupIds)
            }
            canUndo={store.canUndo}
            canRedo={store.canRedo}
            onUndo={() => void store.undo()}
            onRedo={() => void store.redo()}
            onQuickCreate={async (title, parentId, insertAt) => {
              return store.createTask({
                title,
                priority: 'none',
                dueDate: null,
                parentId,
                insertAt,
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
        onToggleHideToasts={() => void store.toggleHideToasts()}
        onToggleShakeToReportBug={() => void store.toggleShakeToReportBug()}
        onOpenBugReport={() => {
          const ctx = buildCurrentBugContext('settings');
          setSettingsOpen(false);
          setBugReport({ open: true, context: ctx });
        }}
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

      <BugReportModal
        isOpen={bugReport.open}
        context={bugReport.context}
        onClose={() => setBugReport((prev) => ({ ...prev, open: false }))}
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

      {/* Stacked bottom notifications (click to unstack and pick which action to undo) */}
      <ToastStack
        toasts={store.toasts}
        onDismiss={store.dismissToast}
        onClearAll={store.clearAllToasts}
        onPauseChange={store.setToastsPaused}
      />
    </div>
  );
}
export default App;
