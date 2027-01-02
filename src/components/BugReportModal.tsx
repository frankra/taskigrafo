import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Bug, Check, Copy, ExternalLink, Mail, X } from 'lucide-react';
import {
  BUG_REPORT_EMAIL,
  buildBugReportGmailUrl,
  buildBugReportMailtoUrl,
  buildBugReportMarkdown,
  buildGitHubIssueUrl,
  getRecordedErrors,
  type BugReportContext,
} from '../lib/bugReport';

interface BugReportModalProps {
  isOpen: boolean;
  context: BugReportContext;
  onClose: () => void;
}

export function BugReportModal({ isOpen, context, onClose }: BugReportModalProps) {
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [copied, setCopied] = useState(false);

  // Reset form state only when the dialog opens (never on parent re-renders)
  useEffect(() => {
    if (!isOpen) return;
    setSummary('');
    setDescription('');
    setCopied(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const diagnosticsPreview = useMemo(
    () => (isOpen ? buildBugReportMarkdown(context, description) : ''),
    [context, description, isOpen],
  );

  const errorCount = isOpen ? getRecordedErrors().length : 0;

  if (!isOpen) return null;

  const handleOpenGitHub = () => {
    const url = buildGitHubIssueUrl(context, summary, description);
    window.open(url, '_blank', 'noopener,noreferrer');
    onClose();
  };

  const handleOpenEmail = () => {
    const url = buildBugReportMailtoUrl(context, summary, description);
    window.location.href = url;
    onClose();
  };

  const handleOpenGmail = () => {
    const url = buildBugReportGmailUrl(context, summary, description);
    window.open(url, '_blank', 'noopener,noreferrer');
    onClose();
  };

  const handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(diagnosticsPreview);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bug-report-title"
        className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:max-w-lg sm:rounded-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Bug className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h2
              id="bug-report-title"
              className="text-sm font-semibold text-slate-900 dark:text-slate-100"
            >
              Report a Bug
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close bug report dialog"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="custom-scrollbar flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          {/* Public privacy warning (especially if user manually attaches a screenshot) */}
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-800/80 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <strong>GitHub issues are public.</strong> The diagnostics below never include your
              task titles, notes, list names, or email. If you choose to attach a screenshot on
              GitHub, please crop or blur any private tasks or personal data first — anything
              attached will be publicly visible.
            </div>
          </div>

          <div>
            <label
              htmlFor="bug-summary"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Short summary <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="bug-summary"
              type="text"
              maxLength={100}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="e.g., Dragging a subtask in Chart view didn't update"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40"
            />
          </div>

          <div>
            <label
              htmlFor="bug-description"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              What happened? <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <textarea
              id="bug-description"
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Steps to reproduce or what you expected..."
              className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40"
            />
          </div>

          {/* Diagnostics preview */}
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Included diagnostics &amp; error logs{' '}
                <span className="font-normal text-slate-400">
                  ({errorCount} {errorCount === 1 ? 'error' : 'errors'} captured)
                </span>
              </span>
              <button
                type="button"
                onClick={() => void handleCopyReport()}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    <span className="text-emerald-600 dark:text-emerald-400">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
            <pre className="custom-scrollbar max-h-36 overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[10px] leading-relaxed whitespace-pre-wrap text-slate-600 dark:border-slate-800 dark:bg-slate-950/70 dark:text-slate-300">
              {diagnosticsPreview}
            </pre>
          </div>

          {/* Two main submission options */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleOpenGitHub}
              className="flex w-full items-start gap-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50 dark:border-indigo-800/80 dark:bg-indigo-950/35 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/60 cursor-pointer"
            >
              <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Report via GitHub Issue
                  </span>
                  <span className="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-300">
                    Preferred
                  </span>
                  <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    GitHub account required
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                  <strong className="font-semibold text-slate-800 dark:text-slate-200">
                    Requires signing in to GitHub.
                  </strong>{' '}
                  Opens a pre-filled issue where you will need to review and click Submit to create
                  the ticket.
                </p>
              </div>
            </button>

            <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-start gap-3">
                <Mail className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Report via Email
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    Send the same diagnostics to{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {BUG_REPORT_EMAIL}
                    </span>{' '}
                    (no GitHub account needed).
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleOpenGmail}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Open in Gmail
                    </button>
                    <button
                      type="button"
                      onClick={handleOpenEmail}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Mail className="h-3 w-3" />
                      Default Mail App
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-slate-100 px-5 py-3 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
