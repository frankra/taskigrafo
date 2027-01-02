import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildBugReportMailtoUrl,
  buildBugReportMarkdown,
  buildGitHubIssueUrl,
  clearRecordedErrors,
  describeScreenContext,
  recordBugReportError,
  sanitizeDiagnosticText,
} from './bugReport';

describe('bugReport diagnostics & sanitization', () => {
  beforeEach(() => {
    clearRecordedErrors();
  });

  it('redacts emails and OAuth tokens from diagnostic logs', () => {
    const raw =
      'Failed for alice@example.com with Authorization: Bearer ya29.secretToken123 and ?access_token=abc999';
    const clean = sanitizeDiagnosticText(raw);
    expect(clean).not.toContain('alice@example.com');
    expect(clean).not.toContain('ya29.secretToken123');
    expect(clean).not.toContain('abc999');
    expect(clean).toContain('[redacted-email]');
    expect(clean).toContain('Bearer [redacted]');
    expect(clean).toContain('access_token=[redacted]');
  });

  it('identifies active screen and related source files accurately', () => {
    const ctx = describeScreenContext({
      trigger: 'shake',
      viewMode: 'graph',
      openModal: 'task',
    });
    expect(ctx.screenLabel).toBe('Graph (Chart) View → Task Modal');
    expect(ctx.relatedFiles).toContain('src/components/GraphView.tsx');
    expect(ctx.relatedFiles).toContain('src/components/TaskModal.tsx');
    expect(ctx.relatedFiles).toContain('src/hooks/useTaskStore.ts');
  });

  it('builds a pre-filled GitHub issue URL containing sanitized errors and screen info', () => {
    recordBugReportError({
      kind: 'error',
      message: 'TypeError for user@domain.com',
      source: 'src/components/ListView.tsx:42',
    });

    const md = buildBugReportMarkdown(
      {
        trigger: 'shake',
        viewMode: 'list',
        theme: 'dark',
        syncStatus: 'connected',
      },
      'Reordered a subtask and saw an error.',
    );
    expect(md).toContain('List View');
    expect(md).toContain('src/components/ListView.tsx');
    expect(md).toContain('[redacted-email]');
    expect(md).not.toContain('user@domain.com');

    const url = buildGitHubIssueUrl(
      { trigger: 'settings', viewMode: 'list' },
      'Broken drag',
      'Steps here',
    );
    expect(url.startsWith('https://github.com/frankra/todo/issues/new?')).toBe(true);
    expect(url).toContain('labels=bug%2Cuser-reported');
    expect(url).toContain('Broken+drag');

    const mailto = buildBugReportMailtoUrl(
      { trigger: 'shake', viewMode: 'graph' },
      'Chart glitch',
      'Details',
    );
    expect(mailto.startsWith('mailto:taskigrafo@googlegroups.com?subject=')).toBe(true);
    expect(mailto).toContain(encodeURIComponent('[Taskigrafo Bug] Chart glitch'));
  });
});
