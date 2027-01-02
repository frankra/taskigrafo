import { Component, type ErrorInfo, type ReactNode } from 'react';
import { buildGitHubIssueUrl, recordBugReportError } from '../lib/bugReport';
import { clearAllTasks, getAllTasks } from '../lib/db';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Taskigrafo ErrorBoundary caught error:', error, info);
    recordBugReportError({
      kind: 'react-boundary',
      message: error.message || 'React render crash',
      stack: [error.stack, info.componentStack].filter(Boolean).join('\n'),
    });
  }

  private handleReportOnGitHub = () => {
    const url = buildGitHubIssueUrl(
      { trigger: 'error-boundary' },
      this.state.errorMessage.slice(0, 80),
      'The app crashed and showed the ErrorBoundary fallback screen.',
    );
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  private handleReload = () => {
    window.location.reload();
  };

  private handleEmergencyDump = async () => {
    try {
      const tasks = await getAllTasks();
      const blob = new Blob([JSON.stringify({ version: 1, exportedAt: Date.now(), tasks }, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `taskigrafo-emergency-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error('Failed to dump IndexedDB:', err);
    }
  };

  private handleResetDb = async () => {
    try {
      await clearAllTasks();
      window.location.reload();
    } catch (err) {
      console.error('Failed to clear IndexedDB:', err);
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
            Taskigrafo ran into an unexpected error while rendering. Your local data is still in
            this browser.
          </p>
          <pre className="mt-3 max-h-28 overflow-auto rounded-lg bg-slate-100 p-2.5 text-xs text-rose-700 dark:bg-slate-950 dark:text-rose-400">
            {this.state.errorMessage}
          </pre>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.handleReload}
              className="btn-primary rounded-lg px-3.5 py-2 text-xs font-medium"
            >
              Reload app
            </button>
            <button
              type="button"
              onClick={this.handleReportOnGitHub}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Report bug on GitHub
            </button>
            <button
              type="button"
              onClick={() => void this.handleEmergencyDump()}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              Download raw backup
            </button>
            <button
              type="button"
              onClick={() => void this.handleResetDb()}
              className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300 cursor-pointer"
            >
              Clear local database
            </button>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Note: GitHub issues are public. Diagnostics exclude your task titles and personal data
            — if you attach a screenshot on GitHub, blur any private tasks first.
          </p>
        </div>
      </div>
    );
  }
}
