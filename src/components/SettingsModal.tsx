import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Download,
  LogIn,
  LogOut,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DRIVE_APPDATA_SCOPE } from '../lib/driveSync';
import { MAX_SNAPSHOT_BYTES } from '../lib/validation';
import type { AppSettings, FabPosition, SyncMeta, SyncStatusKind, ThemeMode } from '../types/task';
import { SyncBadge } from './SyncBadge';

type SettingsTab = 'general' | 'sync' | 'backup' | 'danger';

const TABS: { id: SettingsTab; label: string; shortLabel: string; icon: typeof Cloud }[] = [
  { id: 'general', label: 'General', shortLabel: 'General', icon: SlidersHorizontal },
  { id: 'sync', label: 'Cloud Sync', shortLabel: 'Sync', icon: Cloud },
  { id: 'backup', label: 'Backup & Privacy', shortLabel: 'Backup', icon: ShieldCheck },
  { id: 'danger', label: 'Danger Zone', shortLabel: 'Danger', icon: AlertTriangle },
];

const SYNC_INTERVAL_PRESETS = [
  { label: '10s', seconds: 10 },
  { label: '30s', seconds: 30 },
  { label: '60s', seconds: 60 },
  { label: '5m', seconds: 300 },
];

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  syncMeta: SyncMeta;
  syncStatus: SyncStatusKind;
  tokenMinutesLeft: number | null;
  hasUnsyncedChanges: boolean;
  isSyncing: boolean;
  isDriveConfigured: boolean;
  isDriveConnected: boolean;
  metrics: {
    totalLive: number;
    completedOwn: number;
    overdue: number;
    maxDepth: number;
    rootCount: number;
  };
  onSignInDrive: () => void;
  onSignOutDrive: () => void;
  onDeleteDriveBackup: () => void;
  onRunSync: () => void;
  onOpenSyncSession: () => void;
  onToggleAutoSync: () => void;
  onSetSyncIntervalSeconds: (seconds: number) => void;
  onSetTheme: (theme: ThemeMode) => void;
  onSetFabPosition: (pos: FabPosition) => void;
  onToggleAutoArchiveCompletedRoots: () => void;
  onToggleAutoArchiveCompletedSubtasks: () => void;
  onToggleReuseArchivedTasks: () => void;
  onExportJson: () => string;
  onImportJson: (raw: string) => Promise<void>;
  onLoadSampleData: () => Promise<void>;
  onWipeAllTasks: () => Promise<void>;
}

export function SettingsModal({
  isOpen,
  onClose,
  settings,
  syncMeta,
  syncStatus,
  tokenMinutesLeft,
  hasUnsyncedChanges,
  isSyncing,
  isDriveConfigured,
  isDriveConnected,
  metrics,
  onSignInDrive,
  onSignOutDrive,
  onDeleteDriveBackup,
  onRunSync,
  onOpenSyncSession,
  onToggleAutoSync,
  onSetSyncIntervalSeconds,
  onSetTheme,
  onSetFabPosition,
  onToggleAutoArchiveCompletedRoots,
  onToggleAutoArchiveCompletedSubtasks,
  onToggleReuseArchivedTasks,
  onExportJson,
  onImportJson,
  onLoadSampleData,
  onWipeAllTasks,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [customIntervalInput, setCustomIntervalInput] = useState(
    String(settings.syncIntervalSeconds),
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [confirmDeleteBackup, setConfirmDeleteBackup] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<{
    kind: 'idle' | 'checking' | 'up-to-date' | 'updating' | 'error';
    message?: string;
  }>({ kind: 'idle' });
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setCustomIntervalInput(String(settings.syncIntervalSeconds));
  }, [settings.syncIntervalSeconds]);

  useEffect(() => {
    if (!isOpen) {
      setImportError(null);
      setConfirmWipe(false);
      setConfirmDeleteBackup(false);
      setUpdateStatus({ kind: 'idle' });
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCheckForUpdates = async () => {
    if (updateStatus.kind === 'checking' || updateStatus.kind === 'updating') return;

    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      setUpdateStatus({
        kind: 'error',
        message: 'Service Worker updates are not supported in this browser.',
      });
      return;
    }

    if (!navigator.onLine) {
      setUpdateStatus({ kind: 'error', message: 'Offline — connect to the internet to check.' });
      return;
    }

    setUpdateStatus({ kind: 'checking', message: 'Checking for updates…' });

    let controllerChanged = false;
    const onControllerChange = () => {
      controllerChanged = true;
      setUpdateStatus({ kind: 'updating', message: 'Update installed — reloading…' });
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange, { once: true });

    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
        setUpdateStatus({
          kind: 'up-to-date',
          message: 'No offline service worker active yet (try reloading).',
        });
        return;
      }

      await registration.update();

      if (controllerChanged) return;

      const pending = registration.installing ?? registration.waiting;
      if (pending) {
        setUpdateStatus({ kind: 'updating', message: 'Update found — installing…' });
        const onStateChange = () => {
          if (pending.state === 'activated' || pending.state === 'installed') {
            setUpdateStatus({ kind: 'updating', message: 'Update ready — reloading…' });
            window.location.reload();
          }
        };
        pending.addEventListener('statechange', onStateChange);
        // Fallback if already installed/waiting
        if (pending.state === 'installed' || pending.state === 'activated') {
          window.location.reload();
        }
        return;
      }

      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      setUpdateStatus({ kind: 'up-to-date', message: 'You are on the latest version.' });
    } catch {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      setUpdateStatus({
        kind: 'error',
        message: 'Could not check for updates. Check your connection and try again.',
      });
    }
  };

  const handleDownloadBackup = () => {
    const json = onExportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `taskigrafo-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    try {
      if (file.size > MAX_SNAPSHOT_BYTES) {
        throw new Error(
          `Backup file is too large (max ${Math.round(MAX_SNAPSHOT_BYTES / (1024 * 1024))} MB).`,
        );
      }
      const text = await file.text();
      await onImportJson(text);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import JSON file.');
    } finally {
      e.target.value = '';
    }
  };

  // Mobile horizontal swipe between sections
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!swipeStartRef.current || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - swipeStartRef.current.x;
    const dy = e.changedTouches[0].clientY - swipeStartRef.current.y;
    swipeStartRef.current = null;

    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.3) return;
    const currentIdx = TABS.findIndex((t) => t.id === activeTab);
    if (dx < 0 && currentIdx < TABS.length - 1) {
      setActiveTab(TABS[currentIdx + 1].id);
    } else if (dx > 0 && currentIdx > 0) {
      setActiveTab(TABS[currentIdx - 1].id);
    }
  };

  const commitCustomInterval = () => {
    const parsed = Number.parseInt(customIntervalInput, 10);
    if (Number.isNaN(parsed)) {
      setCustomIntervalInput(String(settings.syncIntervalSeconds));
      return;
    }
    const clamped = Math.min(3600, Math.max(5, parsed));
    setCustomIntervalInput(String(clamped));
    onSetSyncIntervalSeconds(clamped);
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
        aria-labelledby="settings-modal-title"
        className="flex h-[84dvh] max-h-[620px] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:h-[540px]"
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h2
            id="settings-modal-title"
            className="text-sm font-semibold text-slate-900 dark:text-slate-100"
          >
            Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mobile Tab Strip (< sm) */}
        <div
          role="tablist"
          aria-label="Settings sections"
          className="grid shrink-0 grid-cols-4 gap-1 border-b border-slate-100 bg-slate-50/80 px-2.5 py-2 dark:border-slate-800 dark:bg-slate-950/50 sm:hidden"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            const isDanger = tab.id === 'danger';
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`flex flex-col items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? isDanger
                      ? 'bg-rose-50 text-rose-700 shadow-xs ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800'
                      : 'bg-white text-indigo-700 shadow-xs ring-1 ring-slate-200 dark:bg-slate-800 dark:text-indigo-300 dark:ring-slate-700'
                    : isDanger
                      ? 'text-rose-600/80 hover:bg-rose-50/50 dark:text-rose-400/80'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Main Body: Desktop Sidebar + Content Pane */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Desktop Left Sidebar (sm+) */}
          <nav
            aria-label="Settings sections"
            className="hidden w-52 shrink-0 flex-col gap-1 border-r border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/40 sm:flex"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              const isDanger = tab.id === 'danger';
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                    isActive
                      ? isDanger
                        ? 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:ring-rose-800'
                        : 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/80 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700'
                      : isDanger
                        ? 'text-rose-600 hover:bg-rose-50/60 dark:text-rose-400 dark:hover:bg-rose-950/30'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/60 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Active Section Content (supports left/right touch swipe on mobile) */}
          <div
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="custom-scrollbar flex-1 overflow-y-auto p-5 text-sm"
          >
            {activeTab === 'general' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    General
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Customize appearance, layout controls, and view your local task stats.
                  </p>
                </div>

                {/* App Version & Update Check */}
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        App Version
                      </span>
                      <span
                        title={`Build commit: ${__APP_COMMIT__}`}
                        className="rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {__APP_COMMIT__}
                      </span>
                    </div>
                    <div
                      className={`mt-0.5 text-[11px] ${
                        updateStatus.kind === 'error'
                          ? 'text-rose-600 dark:text-rose-400'
                          : updateStatus.kind === 'up-to-date'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : updateStatus.kind === 'updating'
                              ? 'text-indigo-600 dark:text-indigo-400'
                              : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {updateStatus.message ?? 'Installed build commit baked in at build time.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={updateStatus.kind === 'checking' || updateStatus.kind === 'updating'}
                    onClick={() => void handleCheckForUpdates()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        updateStatus.kind === 'checking' || updateStatus.kind === 'updating'
                          ? 'animate-spin'
                          : ''
                      }`}
                    />
                    {updateStatus.kind === 'checking'
                      ? 'Checking…'
                      : updateStatus.kind === 'updating'
                        ? 'Updating…'
                        : 'Check for updates'}
                  </button>
                </section>

                {/* Local Graph Overview */}
                <section>
                  <h4 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    Local Graph Overview
                  </h4>
                  <div className="grid grid-cols-4 gap-2">
                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {metrics.totalLive}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Tasks</div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                        {metrics.completedOwn}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Done</div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="text-base font-bold text-rose-600 dark:text-rose-400">
                        {metrics.overdue}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">Overdue</div>
                    </div>
                    <div className="rounded-xl border border-slate-100 bg-slate-50 p-2.5 text-center dark:border-slate-800 dark:bg-slate-950/60">
                      <div className="text-base font-bold text-indigo-600 dark:text-indigo-400">
                        {metrics.maxDepth}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        Max Depth
                      </div>
                    </div>
                  </div>
                </section>

                {/* Theme */}
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Appearance
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Switch between light and dark color themes.
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => onSetTheme('light')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        settings.theme === 'light'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      <Sun className="h-3.5 w-3.5" />
                      Light
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetTheme('dark')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        settings.theme === 'dark'
                          ? 'bg-slate-950 text-slate-100 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      <Moon className="h-3.5 w-3.5" />
                      Dark
                    </button>
                  </div>
                </section>

                {/* Auto-archive completed root tasks */}
                <section className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Auto-archive completed root tasks
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Automatically move completed root tasks out of the main list and graph. Turn
                      off to archive them manually.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.autoArchiveCompletedRoots}
                    onClick={onToggleAutoArchiveCompletedRoots}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                      settings.autoArchiveCompletedRoots
                        ? 'bg-indigo-600'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        settings.autoArchiveCompletedRoots ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </section>

                {/* Auto-archive completed subtasks */}
                <section className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Auto-archive completed subtasks
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Automatically move completed subtasks into the archive while remembering their
                      parent task.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.autoArchiveCompletedSubtasks}
                    onClick={onToggleAutoArchiveCompletedSubtasks}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                      settings.autoArchiveCompletedSubtasks
                        ? 'bg-indigo-600'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        settings.autoArchiveCompletedSubtasks ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </section>

                {/* Reuse archived tasks */}
                <section className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Reuse archived tasks
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Suggest matching archived tasks as you type a new task so you can reopen and
                      reuse them instead of creating duplicates.
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.reuseArchivedTasks}
                    onClick={onToggleReuseArchivedTasks}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                      settings.reuseArchivedTasks
                        ? 'bg-indigo-600'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        settings.reuseArchivedTasks ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </section>

                {/* Mobile Add Button Side */}
                <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Mobile Add Button Position
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Place the floating “+” button in Graph view on the left or right thumb edge.
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    <button
                      type="button"
                      onClick={() => onSetFabPosition('left')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        settings.fabPosition === 'left'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      Left
                    </button>
                    <button
                      type="button"
                      onClick={() => onSetFabPosition('right')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        settings.fabPosition === 'right'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      Right
                    </button>
                  </div>
                </section>
              </div>
            )}

            {activeTab === 'sync' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Cloud Sync (Google Drive)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Stores{' '}
                      <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">db.json</code>{' '}
                      in your hidden{' '}
                      <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">
                        drive.appdata
                      </code>{' '}
                      folder.
                    </p>
                  </div>
                  <SyncBadge
                    status={syncStatus}
                    minutesLeft={tokenMinutesLeft}
                    hasUnsyncedChanges={hasUnsyncedChanges}
                    userEmail={syncMeta.connectedEmail}
                    userName={syncMeta.connectedName}
                    userPicture={syncMeta.connectedPicture}
                    showHoverCard={false}
                    onClick={onOpenSyncSession}
                    title="Manage Google Drive session"
                  />
                </div>

                {!isDriveConfigured ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs leading-relaxed text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-200">
                    <strong>Not configured yet:</strong> To enable cloud sync, set{' '}
                    <code className="rounded bg-amber-100 px-1 dark:bg-amber-900/60">
                      VITE_GOOGLE_CLIENT_ID
                    </code>{' '}
                    in your{' '}
                    <code className="rounded bg-amber-100 px-1 dark:bg-amber-900/60">.env</code>{' '}
                    file (scope:{' '}
                    <code className="rounded bg-amber-100 px-1 break-all dark:bg-amber-900/60">
                      {DRIVE_APPDATA_SCOPE}
                    </code>
                    ). The app works 100% locally without it.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {syncMeta.connectedEmail && (
                      <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/60">
                        {syncMeta.connectedPicture ? (
                          <img
                            src={syncMeta.connectedPicture}
                            alt={syncMeta.connectedName ?? syncMeta.connectedEmail}
                            referrerPolicy="no-referrer"
                            className="h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                          />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                            {(syncMeta.connectedName ?? syncMeta.connectedEmail)
                              .slice(0, 2)
                              .toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 leading-tight">
                          {syncMeta.connectedName && (
                            <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {syncMeta.connectedName}
                            </div>
                          )}
                          <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                            Linked to {syncMeta.connectedEmail}
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <span>
                        {syncMeta.lastSyncedAt
                          ? `Last synced: ${new Date(syncMeta.lastSyncedAt).toLocaleString()}`
                          : 'Never synced with Drive'}
                      </span>
                      {hasUnsyncedChanges && (
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          Unsynced local changes
                        </span>
                      )}
                    </div>

                    {syncMeta.lastError && (
                      <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                        {syncMeta.lastError}
                      </p>
                    )}

                    {/* Auto-sync toggle + interval config */}
                    <div className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Auto-sync while connected
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            Automatically pushes edits and checks Drive every{' '}
                            {settings.syncIntervalSeconds}s
                          </div>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={settings.autoSyncEnabled}
                          onClick={onToggleAutoSync}
                          className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                            settings.autoSyncEnabled
                              ? 'bg-indigo-600'
                              : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        >
                          <span
                            className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                              settings.autoSyncEnabled ? 'translate-x-4' : 'translate-x-0'
                            }`}
                          />
                        </button>
                      </div>

                      <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
                        <label
                          htmlFor="sync-interval-seconds"
                          className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-300"
                        >
                          Refresh interval (seconds)
                        </label>
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-700 dark:bg-slate-800">
                            {SYNC_INTERVAL_PRESETS.map((preset) => (
                              <button
                                key={preset.seconds}
                                type="button"
                                disabled={!settings.autoSyncEnabled}
                                onClick={() => onSetSyncIntervalSeconds(preset.seconds)}
                                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 ${
                                  settings.syncIntervalSeconds === preset.seconds
                                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-950 dark:text-slate-100'
                                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                                }`}
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              id="sync-interval-seconds"
                              type="number"
                              min={5}
                              max={3600}
                              disabled={!settings.autoSyncEnabled}
                              value={customIntervalInput}
                              onChange={(e) => setCustomIntervalInput(e.target.value)}
                              onBlur={commitCustomInterval}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitCustomInterval();
                              }}
                              className="w-20 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none disabled:opacity-40 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                            />
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              sec (min 5s)
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={onRunSync}
                        disabled={isSyncing}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                        {isSyncing ? 'Syncing…' : 'Sync Now'}
                      </button>

                      {!isDriveConnected ? (
                        <button
                          type="button"
                          onClick={onSignInDrive}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <LogIn className="h-3.5 w-3.5" />
                          Connect Google
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onSignOutDrive}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          Disconnect
                        </button>
                      )}
                    </div>

                    <p className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                      Connecting contacts Google LLC, stores{' '}
                      <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">db.json</code> in
                      your private Google Drive{' '}
                      <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">
                        appDataFolder
                      </code>
                      , and caches your Google name/email and short-lived (~1h) access token locally
                      in IndexedDB so your session survives reloads (cleared on expiry or
                      Disconnect). Read our{' '}
                      <a
                        href="./privacy.html"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-indigo-600 underline hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                      >
                        Privacy Policy
                      </a>{' '}
                      and{' '}
                      <a
                        href="./terms.html"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-indigo-600 underline hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                      >
                        Terms of Service
                      </a>
                      .
                    </p>
                  </div>
                )}
              </div>
            )}

            {activeTab === 'backup' && (
              <div className="space-y-5">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Backup & Privacy
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Export or restore local JSON snapshots and manage privacy preferences.
                  </p>
                </div>

                {/* Local JSON Backup */}
                <section className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Local JSON Backup
                    </h4>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Download a portable copy of your task tree or import a previous snapshot.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadBackup}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export db.json
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      Import db.json
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/json,.json,.taskigrafo"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </div>
                  {importError && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{importError}</p>
                  )}
                </section>

                {/* Local Storage & Privacy Notice */}
                <section className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                  <div className="space-y-1.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Local-First Privacy
                    </div>
                    <p>
                      Tasks are stored locally (unencrypted) in this browser&rsquo;s IndexedDB and
                      are never sent to the app operator. No tracking cookies or personal analytics
                      are used (only anonymous, cookieless pageview counts via GoatCounter).
                    </p>
                    <p>
                      On shared computers, use <strong>Danger Zone &rarr; Clear all tasks</strong>{' '}
                      and disconnect Google Drive when finished—disconnecting Drive leaves local
                      tasks on this device.
                    </p>
                  </div>
                </section>

                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Read our{' '}
                  <a
                    href="./privacy.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-indigo-600 underline hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                  >
                    Privacy Policy
                  </a>{' '}
                  and{' '}
                  <a
                    href="./terms.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-indigo-600 underline hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                  >
                    Terms of Service
                  </a>{' '}
                  for full details on local storage and Google Drive permissions.
                </div>
              </div>
            )}

            {activeTab === 'danger' && (
              <div className="space-y-5">
                <div>
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-rose-700 dark:text-rose-400">
                    <AlertTriangle className="h-4 w-4" />
                    Danger Zone
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Destructive actions that overwrite or permanently remove your tasks or cloud
                    backup.
                  </p>
                </div>

                {/* Reset sample data */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Reset to sample task tree
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      Replaces your current local tasks with the starter example tasks.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onLoadSampleData()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset sample data
                  </button>
                </div>

                {/* Clear all tasks */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/40 p-4 dark:border-rose-900/70 dark:bg-rose-950/20">
                  <div>
                    <div className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                      Clear all local tasks
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      Removes every task from this device
                      {syncMeta.driveFileId
                        ? ' (and creates tombstones to clear Drive on next sync).'
                        : '.'}
                    </div>
                  </div>

                  {!confirmWipe ? (
                    <button
                      type="button"
                      onClick={() => setConfirmWipe(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/50 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clear all tasks
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                        Confirm?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void onWipeAllTasks();
                          setConfirmWipe(false);
                        }}
                        className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 cursor-pointer"
                      >
                        Yes, clear
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmWipe(false)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>

                {/* Delete Google Drive backup */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/40 p-4 dark:border-rose-900/70 dark:bg-rose-950/20">
                  <div>
                    <div className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                      Delete Google Drive backup
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                      {syncMeta.driveFileId
                        ? 'Permanently deletes db.json from your Google Drive app folder and disconnects Drive so auto-sync will not re-upload it. Local tasks stay intact.'
                        : 'No linked Google Drive backup exists on this device.'}
                    </div>
                  </div>

                  {syncMeta.driveFileId ? (
                    !confirmDeleteBackup ? (
                      <button
                        type="button"
                        disabled={isSyncing}
                        onClick={() => setConfirmDeleteBackup(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-50 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Drive backup
                      </button>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                          Delete remote db.json?
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteDriveBackup();
                            setConfirmDeleteBackup(false);
                          }}
                          className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 cursor-pointer"
                        >
                          Yes, delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBackup(false)}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )
                  ) : (
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] text-slate-400 dark:bg-slate-800 dark:text-slate-500">
                      Not linked
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Mobile swipe hint dots */}
        <div className="flex shrink-0 items-center justify-center gap-1.5 border-t border-slate-100 py-2 dark:border-slate-800 sm:hidden">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-label={`Go to ${tab.label}`}
              className={`h-1.5 rounded-full transition-all cursor-pointer ${
                activeTab === tab.id
                  ? tab.id === 'danger'
                    ? 'w-5 bg-rose-500'
                    : 'w-5 bg-indigo-600'
                  : 'w-1.5 bg-slate-300 dark:bg-slate-700'
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
