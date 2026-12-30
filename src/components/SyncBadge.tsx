import { Cloud, CloudOff, CloudUpload, RefreshCw, WifiOff, X } from 'lucide-react';
import type { SyncStatusKind } from '../types/task';

interface SyncBadgeProps {
  status: SyncStatusKind;
  minutesLeft?: number | null;
  hasUnsyncedChanges?: boolean;
  userEmail?: string | null;
  userName?: string | null;
  userPicture?: string | null;
  /** Icon-only fixed square (used on mobile header) */
  compact?: boolean;
  showHoverCard?: boolean;
  onClick: () => void;
  title?: string;
}

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || '?').trim();
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function StatusIcon({ status, compact }: { status: SyncStatusKind; compact: boolean }) {
  const sizeClass = compact ? 'h-4 w-4' : 'h-3.5 w-3.5';

  if (status === 'local') {
    return <CloudOff className={`${sizeClass} shrink-0`} />;
  }

  if (status === 'expired') {
    return <RefreshCw className={`${sizeClass} shrink-0`} />;
  }

  if (status === 'connected') {
    return <CloudUpload className={`${sizeClass} shrink-0`} />;
  }

  if (status === 'syncing') {
    return <RefreshCw className={`${sizeClass} shrink-0 animate-spin`} />;
  }

  if (status === 'expiring') {
    // Yellow/amber cloud with small circling refresh icon at bottom-right
    return (
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <Cloud className={sizeClass} />
        <span className="absolute -right-1 -bottom-1 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-amber-100 text-amber-800 ring-1 ring-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-700">
          <RefreshCw className="h-2 w-2 stroke-[2.75]" />
        </span>
      </span>
    );
  }

  if (status === 'network-error') {
    // Amber cloud with broken Wi-Fi badge at bottom-right
    return (
      <span className="relative inline-flex shrink-0 items-center justify-center">
        <Cloud className={sizeClass} />
        <span className="absolute -right-1 -bottom-1 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-amber-100 text-amber-800 ring-1 ring-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-700">
          <WifiOff className="h-2 w-2 stroke-[2.75]" />
        </span>
      </span>
    );
  }

  // Non-network sync error: red cloud with small X badge
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center">
      <Cloud className={sizeClass} />
      <span className="absolute -right-1 -bottom-1 flex h-2.5 w-2.5 items-center justify-center rounded-full bg-rose-600 text-white ring-1 ring-white dark:ring-slate-900">
        <X className="h-2 w-2 stroke-[3]" />
      </span>
    </span>
  );
}

export function SyncBadge({
  status,
  minutesLeft = null,
  hasUnsyncedChanges = false,
  userEmail = null,
  userName = null,
  userPicture = null,
  compact = false,
  showHoverCard = true,
  onClick,
  title,
}: SyncBadgeProps) {
  let label = 'Local';
  let classes =
    'bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 dark:hover:bg-slate-700';

  if (status === 'syncing') {
    label = 'Syncing';
    classes =
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800';
  } else if (status === 'connected') {
    label = minutesLeft !== null ? `Synced · ${minutesLeft}m` : 'Connected';
    classes =
      'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-900/50';
  } else if (status === 'expiring') {
    label = minutesLeft !== null ? `${minutesLeft}m left` : 'Expiring';
    classes =
      'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700 dark:hover:bg-amber-900/50 animate-sync-double-pulse-amber';
  } else if (status === 'expired') {
    label = 'Expired';
    classes =
      'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700 dark:hover:bg-amber-900/50 animate-sync-double-pulse-amber';
  } else if (status === 'network-error') {
    label = 'Offline';
    classes =
      'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100/70 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-700 dark:hover:bg-amber-900/50 animate-sync-double-pulse-amber';
  } else if (status === 'error') {
    label = 'Sync err';
    classes =
      'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100/70 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-700 dark:hover:bg-rose-900/50 animate-sync-double-pulse';
  }

  const hasAccountInfo = Boolean(userEmail || userName);
  const actionHint =
    status === 'connected' || status === 'network-error'
      ? 'Click to sync now'
      : status === 'syncing'
        ? 'Sync in progress'
        : 'Click to reconnect';

  return (
    <div className="group/sync relative inline-flex">
      <button
        type="button"
        onClick={status === 'syncing' ? undefined : onClick}
        disabled={status === 'syncing'}
        aria-label={title ?? `${label} — ${actionHint}`}
        title={title ?? (userEmail ? `${label} (${userEmail}) · ${actionHint}` : `${label} · ${actionHint}`)}
        className={
          compact
            ? `inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors cursor-pointer disabled:cursor-wait ${classes}`
            : `inline-flex h-8 w-[124px] shrink-0 items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors cursor-pointer disabled:cursor-wait ${classes}`
        }
      >
        <StatusIcon status={status} compact={compact} />
        {!compact && <span className="truncate whitespace-nowrap">{label}</span>}
        {!compact && hasUnsyncedChanges && (status === 'connected' || status === 'expiring') && (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500"
            title="Pending local changes"
          />
        )}
      </button>

      {/* Hover popover showing signed-in / linked Google account (desktop) */}
      {showHoverCard && !compact && hasAccountInfo && (
        <div
          role="tooltip"
          className="pointer-events-none invisible absolute top-full right-0 z-50 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-3 opacity-0 shadow-xl transition-all duration-150 group-hover/sync:visible group-hover/sync:opacity-100 dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2.5">
            {userPicture ? (
              <img
                src={userPicture}
                alt={userName ?? userEmail ?? 'Google account'}
                referrerPolicy="no-referrer"
                className="h-9 w-9 shrink-0 rounded-full border border-slate-200 object-cover dark:border-slate-700"
              />
            ) : (
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                {getInitials(userName, userEmail)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              {userName && (
                <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {userName}
                </div>
              )}
              {userEmail && (
                <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  {userEmail}
                </div>
              )}
            </div>
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 pt-2 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <span>
              {status === 'connected'
                ? `Active · ${minutesLeft ?? 60}m left`
                : status === 'expiring'
                  ? `Expiring soon · ${minutesLeft ?? 0}m left`
                  : status === 'expired'
                    ? 'Linked account · Expired'
                    : status === 'network-error'
                      ? 'Offline · Sync paused'
                      : status === 'error'
                        ? 'Backup failed'
                        : status === 'syncing'
                          ? 'Syncing with Drive…'
                          : 'Linked Google account'}
            </span>
            <span className="font-medium text-indigo-600 dark:text-indigo-400">{actionHint}</span>
          </div>
        </div>
      )}
    </div>
  );
}
