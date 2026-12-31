import { useEffect } from 'react';
import {
  AlertCircle,
  Clock,
  Cloud,
  CloudOff,
  CloudUpload,
  LogIn,
  LogOut,
  RefreshCw,
  WifiOff,
  X,
} from 'lucide-react';
import type { SyncMeta, SyncStatusKind } from '../types/task';

interface SyncSessionModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: SyncStatusKind;
  minutesLeft: number | null;
  hasUnsyncedChanges: boolean;
  syncMeta: SyncMeta;
  autoSyncEnabled: boolean;
  syncIntervalSeconds: number;
  isSyncing: boolean;
  isDriveConfigured: boolean;
  isDriveConnected: boolean;
  onSignIn: () => Promise<void>;
  onRefreshSession: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onDisconnect: () => Promise<void>;
}

export function SyncSessionModal({
  isOpen,
  onClose,
  status,
  minutesLeft,
  hasUnsyncedChanges,
  syncMeta,
  autoSyncEnabled,
  syncIntervalSeconds,
  isSyncing,
  isDriveConfigured,
  isDriveConnected,
  onSignIn,
  onRefreshSession,
  onSyncNow,
  onDisconnect,
}: SyncSessionModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isWarning = status === 'expiring' || status === 'expired' || status === 'network-error';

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
        aria-labelledby="sync-session-title"
        className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Cloud className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h2
              id="sync-session-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Google Drive Session
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {!isDriveConfigured ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-200">
              <p className="font-semibold">Google Drive Sync is not configured in this build.</p>
              <p className="mt-1 leading-relaxed">
                Set{' '}
                <code className="rounded bg-amber-100 px-1 dark:bg-amber-900/60">
                  VITE_GOOGLE_CLIENT_ID
                </code>{' '}
                when building to enable one-click Google sign-in across devices.
              </p>
            </div>
          ) : (
            <>
              {/* Linked Google Account card */}
              {(syncMeta.connectedEmail || syncMeta.connectedName) && (
                <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-700 dark:bg-slate-950/60">
                  {syncMeta.connectedPicture ? (
                    <img
                      src={syncMeta.connectedPicture}
                      alt={syncMeta.connectedName ?? syncMeta.connectedEmail ?? 'Google account'}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                      {(syncMeta.connectedName ?? syncMeta.connectedEmail ?? '?')
                        .slice(0, 2)
                        .toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                      Linked Account
                    </div>
                    {syncMeta.connectedName && (
                      <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {syncMeta.connectedName}
                      </div>
                    )}
                    {syncMeta.connectedEmail && (
                      <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {syncMeta.connectedEmail}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Status summary card */}
              <div
                className={`rounded-xl border p-3.5 ${
                  status === 'connected'
                    ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/80 dark:bg-emerald-950/30'
                    : isWarning
                      ? 'border-amber-300 bg-amber-50/70 dark:border-amber-700/80 dark:bg-amber-950/30'
                      : status === 'error'
                        ? 'border-rose-200 bg-rose-50/60 dark:border-rose-800/80 dark:bg-rose-950/30'
                        : 'border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950/60'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                  {status === 'connected' ? (
                    <>
                      <CloudUpload className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Connected · {minutesLeft ?? 60} min remaining</span>
                    </>
                  ) : status === 'expiring' ? (
                    <>
                      <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <span>Expiring soon · {minutesLeft ?? 0} min left</span>
                    </>
                  ) : status === 'expired' ? (
                    <>
                      <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <span>Session expired</span>
                    </>
                  ) : status === 'network-error' ? (
                    <>
                      <WifiOff className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <span>Offline / Network error</span>
                    </>
                  ) : status === 'error' ? (
                    <>
                      <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                      <span>Cloud backup failed</span>
                    </>
                  ) : (
                    <>
                      <CloudOff className="h-4 w-4 text-slate-500" />
                      <span>Local-only mode</span>
                    </>
                  )}
                </div>

                <p className="mt-1.5 leading-relaxed text-slate-600 dark:text-slate-300">
                  {status === 'connected'
                    ? autoSyncEnabled
                      ? `Auto-syncing edits and checking Google Drive every ${syncIntervalSeconds}s.`
                      : 'Connected to Google Drive. Use Sync Now or enable auto-sync in Settings.'
                    : status === 'expiring'
                      ? 'Your 1-hour Google Drive token expires shortly. Refresh now to keep auto-sync running without interruption.'
                      : status === 'expired'
                        ? 'Google access tokens last 1 hour in browser apps. Refresh your login to resume syncing across devices.'
                        : status === 'network-error'
                          ? syncMeta.lastError ?? 'No internet connection. Your changes are safe locally and will sync when back online.'
                          : status === 'error'
                            ? syncMeta.lastError ?? 'Could not complete Google Drive backup.'
                            : 'Sign in with Google to sync your tasks across phone, laptop, and desktop via your private Drive app folder.'}
                </p>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/5 pt-2 text-[11px] text-slate-500 dark:border-white/10 dark:text-slate-400">
                  <span>
                    {syncMeta.lastSyncedAt
                      ? `Last synced: ${new Date(syncMeta.lastSyncedAt).toLocaleTimeString()}`
                      : 'Not synced yet'}
                  </span>
                  {hasUnsyncedChanges && (
                    <span className="font-medium text-amber-700 dark:text-amber-400">
                      Unsynced local edits
                    </span>
                  )}
                </div>
              </div>

              {/* Actions */}
              <div className="flex flex-col gap-2">
                {status === 'local' ? (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => {
                      void onSignIn().then(onClose);
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  >
                    <LogIn className="h-4 w-4" />
                    Sign in with Google (1h session)
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => {
                      void onRefreshSession().then(onClose);
                    }}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
                    {isSyncing ? 'Refreshing & Syncing…' : 'Refresh Login (+1h) & Sync'}
                  </button>
                )}

                {isDriveConnected && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={() => {
                      void onSyncNow();
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    Sync Now
                  </button>
                )}

                {(isDriveConnected || syncMeta.driveFileId || syncMeta.lastSyncedAt) && (
                  <button
                    type="button"
                    onClick={() => {
                      void onDisconnect().then(onClose);
                    }}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Disconnect Google Drive
                  </button>
                )}
              </div>

              <p className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                Signing in contacts Google LLC, stores{' '}
                <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">db.json</code> in your
                private Drive{' '}
                <code className="rounded bg-slate-100 px-1 dark:bg-slate-800">appDataFolder</code>,
                and caches your Google name/email locally to verify the linked account. See our{' '}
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
            </>
          )}
        </div>
      </div>
    </div>
  );
}
