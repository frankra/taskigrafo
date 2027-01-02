import { useEffect, useState } from 'react';
import { ChevronDown, Layers, X } from 'lucide-react';
import type { ToastMessage } from '../hooks/useTaskStore';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
  onClearAll: () => void;
  onPauseChange: (paused: boolean) => void;
}

function getToneClasses(tone: ToastMessage['tone']): string {
  if (tone === 'success') {
    return 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/95 dark:text-emerald-200';
  }
  if (tone === 'warning') {
    return 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/95 dark:text-amber-200';
  }
  if (tone === 'error') {
    return 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/95 dark:text-rose-200';
  }
  return 'border-slate-200 bg-white text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
}

export function ToastStack({
  toasts,
  onDismiss,
  onClearAll,
  onPauseChange,
}: ToastStackProps) {
  const [expanded, setExpanded] = useState(false);

  // Auto-collapse when down to 0 or 1 toast
  useEffect(() => {
    if (toasts.length <= 1 && expanded) {
      setExpanded(false);
    }
  }, [expanded, toasts.length]);

  // Pause auto-dismiss timers while the user has unstacked toasts to inspect/undo them
  useEffect(() => {
    onPauseChange(expanded && toasts.length > 1);
    return () => onPauseChange(false);
  }, [expanded, onPauseChange, toasts.length]);

  if (toasts.length === 0) return null;

  const latest = toasts[toasts.length - 1];
  const hiddenCount = toasts.length - 1;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-3 z-50 flex flex-col items-center sm:bottom-4"
    >
      {expanded && toasts.length > 1 ? (
        <div className="pointer-events-auto flex w-full max-w-md flex-col gap-2">
          {/* Header bar for unstacked list */}
          <div className="flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="inline-flex items-center gap-1 rounded-md bg-white/95 px-2 py-0.5 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900/95 dark:ring-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ChevronDown className="h-3 w-3" />
              <span>Stack ({toasts.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setExpanded(false);
                onClearAll();
              }}
              className="rounded-md bg-white/95 px-2 py-0.5 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900/95 dark:ring-slate-700 dark:hover:bg-slate-800 cursor-pointer"
            >
              Clear all
            </button>
          </div>

          {/* All active toasts (newest on top) */}
          <div className="flex max-h-60 flex-col gap-1.5 overflow-y-auto">
            {[...toasts].reverse().map((toast) => (
              <div
                key={toast.id}
                className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg sm:py-2 ${getToneClasses(toast.tone)}`}
              >
                <span className="min-w-0 flex-1">{toast.message}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {toast.action && (
                    <button
                      type="button"
                      onClick={toast.action.onClick}
                      className="btn-primary rounded-lg px-2.5 py-1 text-xs font-semibold"
                    >
                      {toast.action.label}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDismiss(toast.id)}
                    aria-label="Dismiss notification"
                    className="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        /* Collapsed stack: only the latest toast is visible, with subtle stacked-card peek behind it */
        <div className="pointer-events-auto relative w-full max-w-md sm:w-auto sm:min-w-[280px]">
          {hiddenCount >= 2 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-4 -top-2.5 h-4 rounded-t-xl border border-slate-200/80 bg-white/80 shadow-xs dark:border-slate-700/80 dark:bg-slate-900/80"
            />
          )}
          {hiddenCount >= 1 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-2 -top-1.5 h-4 rounded-t-xl border border-slate-200 bg-white/90 shadow-sm dark:border-slate-700 dark:bg-slate-900/90"
            />
          )}

          <div
            onClick={hiddenCount > 0 ? () => setExpanded(true) : undefined}
            role={hiddenCount > 0 ? 'button' : undefined}
            tabIndex={hiddenCount > 0 ? 0 : undefined}
            onKeyDown={
              hiddenCount > 0
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setExpanded(true);
                    }
                  }
                : undefined
            }
            title={hiddenCount > 0 ? 'Click to unstack notifications' : undefined}
            className={`relative flex w-full items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg sm:py-2 ${getToneClasses(latest.tone)} ${
              hiddenCount > 0 ? 'cursor-pointer' : ''
            }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2">
              {hiddenCount > 0 && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  <Layers className="h-2.5 w-2.5" />+{hiddenCount}
                </span>
              )}
              <span className="truncate">{latest.message}</span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {latest.action && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    latest.action?.onClick();
                  }}
                  className="btn-primary rounded-lg px-2.5 py-1 text-xs font-semibold"
                >
                  {latest.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDismiss(latest.id);
                }}
                aria-label="Dismiss notification"
                className="rounded p-0.5 opacity-60 hover:opacity-100 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
