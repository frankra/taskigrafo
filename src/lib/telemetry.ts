/**
 * Phase 2 Placeholder: Anonymous Usage Telemetry
 *
 * TODO(phase-2): Integrate PostHog Cloud (EU) with:
 * - cookieless_mode: 'always' & person_profiles: 'never'
 * - IndexedDB offline telemetry_queue (capped at 200 events) flushed on startup / visibilitychange
 * - PWA install tracking (appinstalled + standalone display-mode check)
 * - Strictly structural metadata only (never task titles, notes, or Google Auth PII)
 * - ePrivacy Directive Art. 5(3) (EDPB Guidelines 2/2023): storing telemetry_queue or
 *   hasLoggedInstall in IndexedDB for analytics requires PRIOR opt-in consent, even with
 *   cookieless_mode: 'always'.
 * - Do NOT read the legacy v1 `analyticsEnabled` boolean as valid consent; introduce a new
 *   versioned consent state (e.g., `analyticsConsentV2: 'unset' | 'granted' | 'denied'`) and
 *   perform zero IndexedDB analytics writes or network requests until granted.
 */

export type TelemetryEvent =
  | { name: 'pwa_installed' }
  | { name: 'pwa_first_standalone_launch' }
  | {
      name: 'task_created';
      props: { depth: number; has_due_date: boolean; priority: string; created_from_view: string };
    }
  | {
      name: 'task_completed';
      props: { depth: number; incomplete_subtask_count: number; was_overdue: boolean };
    }
  | { name: 'view_switched'; props: { from: string; to: string; total_tasks: number } }
  | {
      name: 'drive_sync_completed';
      props: { direction: string; conflict_resolved: boolean; cycles_broken: number };
    };

export function trackEvent(_event: TelemetryEvent): void {
  // No-op in v1 — deferred to Phase 2.
}
