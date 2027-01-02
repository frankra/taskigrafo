import type { ListRole, ListSyncMode, SyncStatusKind, ThemeMode, ViewMode } from '../types/task';

export const GITHUB_ISSUES_NEW_URL = 'https://github.com/frankra/todo/issues/new';
export const BUG_REPORT_EMAIL = 'taskigrafo@googlegroups.com';

export interface RecordedErrorEntry {
  timestamp: string;
  kind: 'error' | 'unhandledrejection' | 'react-boundary';
  message: string;
  source?: string;
  stack?: string;
}

export interface BugReportContext {
  trigger: 'settings' | 'shake' | 'error-boundary';
  viewMode?: ViewMode;
  openModal?: string | null;
  theme?: ThemeMode;
  syncStatus?: SyncStatusKind;
  listSyncMode?: ListSyncMode;
  listRole?: ListRole;
  searchActive?: boolean;
}

const MAX_RECORDED_ERRORS = 15;
const MAX_URL_BODY_CHARS = 4800;

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const BEARER_RE = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const TOKEN_PARAM_RE = /(access_token|id_token|token|key)=([^&\s]+)/gi;

const errorBuffer: RecordedErrorEntry[] = [];
let listenersInstalled = false;

/**
 * Strip potentially sensitive tokens or email addresses before putting logs into a public bug report.
 */
export function sanitizeDiagnosticText(raw: string, maxLen: number = 600): string {
  return raw
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(BEARER_RE, 'Bearer [redacted]')
    .replace(TOKEN_PARAM_RE, '$1=[redacted]')
    .trim()
    .slice(0, maxLen);
}

export function recordBugReportError(entry: Omit<RecordedErrorEntry, 'timestamp'>): void {
  const clean: RecordedErrorEntry = {
    timestamp: new Date().toISOString(),
    kind: entry.kind,
    message: sanitizeDiagnosticText(entry.message || 'Unknown error', 300),
    ...(entry.source ? { source: sanitizeDiagnosticText(entry.source, 200) } : {}),
    ...(entry.stack ? { stack: sanitizeDiagnosticText(entry.stack, 700) } : {}),
  };
  errorBuffer.push(clean);
  if (errorBuffer.length > MAX_RECORDED_ERRORS) {
    errorBuffer.splice(0, errorBuffer.length - MAX_RECORDED_ERRORS);
  }
}

export function getRecordedErrors(): RecordedErrorEntry[] {
  return [...errorBuffer];
}

export function clearRecordedErrors(): void {
  errorBuffer.length = 0;
}

/**
 * Install lightweight global listeners once at startup to capture uncaught errors
 * and unhandled promise rejections in memory (never persisted to storage).
 */
export function initBugReportListeners(): void {
  if (listenersInstalled || typeof window === 'undefined') return;
  listenersInstalled = true;

  window.addEventListener('error', (event) => {
    const src = event.filename
      ? `${event.filename}${event.lineno ? `:${event.lineno}` : ''}${event.colno ? `:${event.colno}` : ''}`
      : undefined;
    const err = event.error as Error | undefined;
    recordBugReportError({
      kind: 'error',
      message: event.message || err?.message || 'Uncaught window error',
      source: src,
      stack: err?.stack,
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const message =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'Unhandled promise rejection';
    recordBugReportError({
      kind: 'unhandledrejection',
      message,
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });
}

export function describeScreenContext(ctx: BugReportContext): {
  screenLabel: string;
  relatedFiles: string[];
} {
  if (ctx.trigger === 'error-boundary') {
    return {
      screenLabel: 'ErrorBoundary Crash Screen',
      relatedFiles: ['src/components/ErrorBoundary.tsx', 'src/App.tsx'],
    };
  }

  const files: string[] = [];
  let screenLabel =
    ctx.viewMode === 'list' ? 'List View' : ctx.viewMode === 'graph' ? 'Graph (Chart) View' : 'App';

  if (ctx.viewMode === 'list') {
    files.push('src/components/ListView.tsx');
  } else if (ctx.viewMode === 'graph') {
    files.push('src/components/GraphView.tsx');
  }

  if (ctx.openModal === 'task') {
    screenLabel += ' → Task Modal';
    files.push('src/components/TaskModal.tsx');
  } else if (ctx.openModal === 'list') {
    screenLabel += ' → List Modal';
    files.push('src/components/ListModal.tsx');
  } else if (ctx.openModal === 'settings') {
    screenLabel += ' → Settings Modal';
    files.push('src/components/SettingsModal.tsx');
  } else if (ctx.openModal === 'sync') {
    screenLabel += ' → Sync Session Modal';
    files.push('src/components/SyncSessionModal.tsx');
  } else if (ctx.openModal === 'delete') {
    screenLabel += ' → Delete Modal';
    files.push('src/components/DeleteModal.tsx');
  }

  files.push('src/hooks/useTaskStore.ts', 'src/App.tsx');
  return { screenLabel, relatedFiles: Array.from(new Set(files)) };
}

export function buildBugReportMarkdown(
  ctx: BugReportContext,
  userDescription: string = '',
): string {
  const { screenLabel, relatedFiles } = describeScreenContext(ctx);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true);
  const viewport =
    typeof window !== 'undefined' ? `${window.innerWidth}×${window.innerHeight}` : 'unknown';
  const online = typeof navigator !== 'undefined' ? (navigator.onLine ? 'Online' : 'Offline') : 'unknown';
  const ua = typeof navigator !== 'undefined' ? sanitizeDiagnosticText(navigator.userAgent, 220) : 'unknown';
  const buildCommit = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : 'dev';

  const triggerLabel =
    ctx.trigger === 'shake'
      ? 'Shake gesture'
      : ctx.trigger === 'error-boundary'
        ? 'Crash fallback screen'
        : 'Settings → Report a Bug';

  const lines: string[] = [
    '### Description / Steps to Reproduce',
    userDescription.trim() || '_Describe what happened and what you expected:_',
    '',
    '### Screen & Environment Diagnostics',
    `- **Build commit:** \`${buildCommit}\``,
    `- **Active screen:** ${screenLabel}`,
    `- **Related files:** ${relatedFiles.map((f) => `\`${f}\``).join(', ')}`,
    `- **Reported via:** ${triggerLabel}`,
    `- **Runtime:** ${isStandalone ? 'Installed PWA (standalone)' : 'Browser tab'} · ${online} · Viewport ${viewport}`,
  ];

  if (ctx.theme) lines.push(`- **Theme:** ${ctx.theme}`);
  if (ctx.syncStatus) lines.push(`- **Sync status:** ${ctx.syncStatus}`);
  if (ctx.listSyncMode) {
    lines.push(`- **Active list mode:** ${ctx.listSyncMode}${ctx.listRole ? ` (${ctx.listRole})` : ''}`);
  }
  if (ctx.searchActive !== undefined) {
    lines.push(`- **Search filter active:** ${ctx.searchActive ? 'yes' : 'no'}`);
  }
  lines.push(`- **User-Agent:** \`${ua}\``);

  const errors = getRecordedErrors();
  lines.push('', '### Recent Error Logs (Sanitized)');
  if (errors.length === 0) {
    lines.push('_No uncaught JavaScript errors were recorded during this session._');
  } else {
    lines.push('```text');
    for (const err of errors.slice(-8)) {
      lines.push(`[${err.timestamp}] (${err.kind}) ${err.message}`);
      if (err.source) lines.push(`  at ${err.source}`);
      if (err.stack) {
        const stackLines = err.stack.split('\n').slice(0, 4).join('\n');
        lines.push(stackLines);
      }
    }
    lines.push('```');
  }

  return lines.join('\n');
}

export const BUG_REPORT_LABELS = 'bug,user-reported';
const MAX_MAILTO_BODY_CHARS = 1800;

export function buildGitHubIssueUrl(
  ctx: BugReportContext,
  summaryTitle: string = '',
  userDescription: string = '',
): string {
  const { screenLabel } = describeScreenContext(ctx);
  const title = summaryTitle.trim()
    ? `[Bug] ${summaryTitle.trim().slice(0, 100)}`
    : `[Bug] Issue on ${screenLabel}`;
  let body = buildBugReportMarkdown(ctx, userDescription);
  if (body.length > MAX_URL_BODY_CHARS) {
    body = `${body.slice(0, MAX_URL_BODY_CHARS)}\n\n_(Truncated to fit URL length limit)_`;
  }
  const params = new URLSearchParams({
    labels: BUG_REPORT_LABELS,
    title,
    body,
  });
  return `${GITHUB_ISSUES_NEW_URL}?${params.toString()}`;
}

export function buildBugReportMailtoUrl(
  ctx: BugReportContext,
  summaryTitle: string = '',
  userDescription: string = '',
): string {
  const { screenLabel } = describeScreenContext(ctx);
  const subject = summaryTitle.trim()
    ? `[Taskigrafo Bug] ${summaryTitle.trim().slice(0, 100)}`
    : `[Taskigrafo Bug] Issue on ${screenLabel}`;
  let body = buildBugReportMarkdown(ctx, userDescription);
  if (body.length > MAX_MAILTO_BODY_CHARS) {
    body = `${body.slice(0, MAX_MAILTO_BODY_CHARS)}\n\n(Truncated — use Copy in Taskigrafo for full logs)`;
  }
  return `mailto:${BUG_REPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function buildBugReportGmailUrl(
  ctx: BugReportContext,
  summaryTitle: string = '',
  userDescription: string = '',
): string {
  const { screenLabel } = describeScreenContext(ctx);
  const subject = summaryTitle.trim()
    ? `[Taskigrafo Bug] ${summaryTitle.trim().slice(0, 100)}`
    : `[Taskigrafo Bug] Issue on ${screenLabel}`;
  let body = buildBugReportMarkdown(ctx, userDescription);
  if (body.length > MAX_MAILTO_BODY_CHARS) {
    body = `${body.slice(0, MAX_MAILTO_BODY_CHARS)}\n\n(Truncated — use Copy in Taskigrafo for full logs)`;
  }
  const params = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: BUG_REPORT_EMAIL,
    su: subject,
    body,
  });
  return `https://mail.google.com/mail/?${params.toString()}`;
}

export function isDeviceMotionSupported(): boolean {
  return typeof window !== 'undefined' && 'DeviceMotionEvent' in window;
}

/**
 * Request DeviceMotion permission on iOS Safari (must be called from a user tap gesture).
 * Returns true if granted or not required (Android / desktop), false if denied.
 */
export async function requestShakePermission(): Promise<boolean> {
  if (!isDeviceMotionSupported()) return false;
  const dme = window.DeviceMotionEvent as unknown as {
    requestPermission?: () => Promise<'granted' | 'denied'>;
  };
  if (typeof dme?.requestPermission === 'function') {
    try {
      const result = await dme.requestPermission();
      return result === 'granted';
    } catch {
      return false;
    }
  }
  return true;
}
