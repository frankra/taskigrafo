# Task Graph Todo App — Project Scope & Plan

## 1. Summary & Vision

A fast, tactile, offline-first hierarchical todo web app (PWA) that represents tasks as an infinitely nestable interactive graph alongside a priority-sorted list view.

**Primary Goals:**

- **Portfolio-First Craft:** Demonstrate strong product taste, interactive graph UX, and local-first systems thinking to hiring teams.
- **Zero Infrastructure Cost:** Run entirely client-side with static hosting and user-owned cloud persistence.
- **Optional Monetization Path:** Keep the architecture clean enough to support public distribution and future paid features without over-engineering v1.

## 2. Functional Requirements

### Core Task Hierarchy & Graph Management

- **Infinite Nested Tasks:** Users can create root tasks and nest subtasks beneath any task to arbitrary depth (parent/subtask tree relationship).
- **Task Metadata:** Each task has a title, optional notes, an optional due date, and an optional priority (e.g., High, Medium, Low, or None).
- **Tree Manipulation:** Users can create, edit, reparent (move under a different parent or promote to root), and delete tasks (with clear handling for child subtrees).
- **Graph Exploration & Focus:** Users can pan, zoom, collapse/expand branches, and focus ("zoom in") on any task as a temporary root to avoid visual clutter on large trees.

### Completion States, Due Dates & Priority Sorting

- **Non-Destructive Task Completion:**
  - Users can mark any task as Done or Undone independently of its subtasks.
  - Marking a parent task as Done does not overwrite the underlying completion state of its subtasks.
- **Visual Representation:**
  - Explicitly Done tasks render with green strikethrough text.
  - Undone subtasks beneath a Done parent render with yellow/amber strikethrough text (indicating they are implicitly closed by the parent without losing their true incomplete status).
  - Active tasks whose due date has passed render in red.
- **Priority Sorting Within Hierarchy:** Tasks with a priority are sorted from highest to lowest within each sibling group while strictly preserving parent/child hierarchy.

### Dual Views

- **Interactive Graph View:** Renders the task hierarchy as a clean, navigable node-and-edge tree chart ordered by priority at every level.
- **Hierarchical List View:** Renders the same task tree as an indented, keyboard-friendly outliner sorted by priority within each hierarchy level, staying in exact sync with the Graph view.

### Sync & Status (Opt-In)

- **Local-First Onboarding:** The app boots straight into local mode with no login wall so new users (and reviewers) can immediately test and use it.
- **Manual Google Drive Sync:** Users can optionally sign in with Google and manually trigger a sync to back up or restore their data via a `db.json` file in Google Drive.
- **Out-of-Sync Indicator:** Display an info badge when local data has unsynced changes relative to Google Drive (exact UX and states to be designed later).

### Usage Telemetry & Product Analytics

- **Install & Usage Tracking:** Collect anonymous product usage metrics to understand adoption and usage patterns, including:
  - PWA installs / standalone launches ("downloads").
  - Task creation, reparenting, and completion rates.
  - Structural graph metrics (max nesting depth, average branching factor, active view: Graph vs. List, priority/due-date usage).
- **User Privacy Control:** Provide a one-tap "Anonymous usage analytics" opt-out toggle in Settings.

## 3. Non-Functional Requirements

- **Zero Server Cost:** No backend servers or paid database hosting; the app runs completely locally in the browser.
- **Offline-First Reliability:** Must work seamlessly offline via PWA / Service Worker and local storage (including offline-resilient telemetry queueing).
- **User-Owned Persistence:** Google Account authentication with Google Drive acting as an opt-in cloud persistence layer (`db.json`).
- **Privacy-Safe Telemetry:** Strictly anonymous, cookieless analytics with zero PII or user-authored task titles/notes transmitted.
- **Graph & Sync Integrity:** Tree invariants (no cycles, no orphaned subtrees) must hold across local edits and offline multi-device Google Drive merges.
- **Future LLM Extensibility:** Architecture should allow integrating Gemini later to decompose complex goals into nested subtasks or suggest priority/schedule adjustments.
- **Public Distribution Ready:** Safe to distribute to strangers without exposing secrets or requiring risky OAuth permissions.

## 4. Technical Architecture & v1 Decisions

### Decided for v1

- **Hosting & Distribution:** GitHub Pages hosting a static Progressive Web App (PWA) with a Service Worker for offline caching and installability.
- **Primary Local Database:** IndexedDB (e.g., via `idb` or Dexie). All reads, writes, and tree traversals happen locally first for instant UI feedback.
- **Authentication & Cloud Sync (Opt-In):**
  - Google Identity Services (GIS) in the browser (public OAuth Client ID locked to Authorized JavaScript Origins).
  - **Scopes:** Strictly use non-sensitive scopes—either `drive.file` (access only to files created by the app) or `drive.appdata` (hidden app folder). Avoid the full `drive` scope to protect user privacy and avoid paid security audits.
  - **Sync Model:** Manual user-triggered sync rather than continuous background syncing. This minimizes friction with GIS's 1-hour access token expiry (no refresh tokens in pure SPAs).
  - **Conflict Safety:** Use Drive file `ETag` + `If-Match` headers on updates to prevent silent overwrites across devices, falling back to a fetch-and-merge flow if a `412 Precondition Failed` occurs.
- **Data Model Scope (v1):** Strict parent/subtask tree (each task has a single nullable `parentId`) stored as a flat normalized collection for fast IndexedDB queries and clean conflict merging.

### Deferred

- Firebase is intentionally excluded from v1 to avoid vendor lock-in and keep the app 100% local-first with user-owned Drive storage.
- Multi-parent DAGs & cross-branch `blocks` edges are deferred to v2 to keep v1 layout, sorting, and mobile UX focused.

## 5. Core Domain Mechanics: Tree Model, Visual States & Sync Integrity

### A. Normalized Storage & Soft-Delete Tombstones

- **Flat Normalized Collection:** Store tasks as flat records (`{ id, parentId, title, completed, priority, dueDate, createdAt, updatedAt, deletedAt }`) rather than deeply nested JSON objects.
- **Why:** Reparenting a subtree is an $O(1)$ update to a single `parentId`, IndexedDB can index directly by `parentId` and `dueDate`, and merging two `db.json` snapshots becomes a deterministic per-task comparison.
- **Sync-Safe Soft Deletes (Tombstones):** Never hard-delete a task immediately when syncing is enabled. Set `deletedAt` so offline devices propagate deletions on merge instead of resurrecting deleted tasks. Periodically prune old tombstones once safely synced.

### B. Derived Visual State & Precedence Rules

Each task stores its own boolean `completed` flag. Display state is derived at render time from the task's own fields plus whether any ancestor is marked completed, following strict visual precedence:

| Precedence | Condition | Visual Style |
| --- | --- | --- |
| 1 (Highest) | Task itself has `completed === true` | Green + strikethrough |
| 2 | Task has `completed === false`, but any ancestor has `completed === true` | Yellow/Amber + strikethrough |
| 3 | Task is active (neither done nor under a done ancestor) and `dueDate < now` | Red |
| 4 (Default) | Active and not overdue (or no due date) | Neutral / default |

- **Why Non-Destructive:** Unchecking a parent task immediately restores the exact pre-existing state of its subtasks (already-finished subtasks stay green; unfinished subtasks return to active/overdue).

### C. Hierarchical Priority Sorting & Tie-Breaking

Both the Graph View and List View run through the same deterministic comparator applied within each sibling group (root tasks compared against roots; children of Task A compared against each other):

1. **Priority Rank:** High > Medium > Low > None (unprioritized tasks sort below prioritized siblings).
2. **Due Date Tie-Breaker:** Earliest `dueDate` first; tasks without a due date sort after dated tasks.
3. **Stable Fallback:** `createdAt` ascending (or optional manual order key) so Graph and List views never drift out of order.

### D. Offline Merge & Cycle Prevention

Even in a single-parent tree, concurrent offline edits can create a cycle during a `412 Precondition Failed` fetch-and-merge (e.g., Device A moves Task 1 under Task 2, while Device B moves Task 2 under Task 1):

- **Per-Task LWW Merge:** Merge individual task records by `updatedAt` timestamp (preserving `deletedAt` tombstones).
- **Post-Merge Cycle Detection:** Walk parent pointers across the merged task set. If a cycle is detected, break it deterministically (e.g., revert the newer conflicting `parentId` or promote the conflicting node to root) and surface a brief non-blocking notice to the user.
- **Orphan Guard:** If a task's `parentId` points to a deleted or missing task after merge, either cascade the soft-delete view or promote the task to root based on explicit delete-subtree semantics.

## 6. Telemetry Design & Solutions

### Solutions Comparison (Zero-Cost Options)

| Option | Free Tier | Pros | Cons |
| --- | --- | --- | --- |
| **PostHog Cloud (EU)** *(Recommended)* | 1M events/mo, 1-year retention; hard cap (no surprise bills) | Supports rich JSON event properties + SQL/funnels for structural metrics (depth, counts, view switches); supports `cookieless_mode: 'always'` & `person_profiles: 'never'` (no cookies/banner needed). | Third-party domain can be blocked by ad blockers (~15–30% undercounting on desktop/privacy browsers). |
| **Umami Cloud** | 100K events/mo, 6-month retention; hard cap | Cookie-free by design; very lightweight and simple dashboard; supports custom events. | Weaker for numeric distributions/aggregations (e.g., tree depth percentiles); smaller free tier. |
| **Cloudflare Workers + Analytics Engine** | 100K writes/day, 10K reads/day | 100% first-party (hardest for ad blockers to drop); full control over custom schema; zero third-party SDKs. | DIY setup; no built-in dashboard (requires querying via SQL API or building custom views). |

### Implementation Details

> **ePrivacy Directive Art. 5(3) Compliance Note:** Per EDPB Guidelines 2/2023, writing `hasLoggedInstall` or `telemetry_queue` to IndexedDB for non-strictly-necessary analytics requires **prior opt-in consent**, regardless of `cookieless_mode: 'always'`. Phase 2 must NOT read the legacy v1 `analyticsEnabled` boolean as valid consent; use a new versioned consent flag (e.g., `analyticsConsentV2: 'unset' | 'granted' | 'denied'`) and perform zero analytics IndexedDB writes until consent is granted.

- **Tracking PWA "Downloads" (Installs):**
  - **Android / Desktop (Chromium):** Listen for `window.addEventListener('appinstalled', ...)` and emit `pwa_installed`.
  - **iOS Safari:** On startup, check `window.matchMedia('(display-mode: standalone)').matches` (or `navigator.standalone`). If true and an IndexedDB flag (`hasLoggedInstall`) is false, emit `pwa_first_standalone_launch` once and set the flag.
- **Offline Queueing:**
  - Store outgoing telemetry events in a capped `telemetry_queue` table in IndexedDB (e.g., max 200 events).
  - Flush the batch when `navigator.onLine` is true (on app startup or `visibilitychange`) and clear on `200 OK`.
- **Privacy & Task-Data Guardrails:**
  - **Never transmit user text:** Strip task titles, descriptions, and notes completely; only emit structural metadata and booleans.
  - **Decouple from Google Auth:** Never call `identify()` with email, name, or Google ID.
  - **Transparency:** Document collected metrics in the Privacy Policy (also required for Google OAuth verification) and honor the Settings opt-out toggle.

**Example Event Schema:**

- `task_created`: `{ depth: 3, has_due_date: true, priority: "high", created_from_view: "graph" }`
- `task_completed`: `{ depth: 1, incomplete_subtask_count: 4, was_overdue: false }`
- `view_switched`: `{ from: "graph", to: "list", total_tasks: 42 }`
- `drive_sync_completed`: `{ direction: "push", conflict_resolved: false, cycles_broken: 0 }`

## 7. Options & Future Possibilities

### A. Multi-Parent DAG & Cross-Task Dependencies (v2)

- Extend the model with a separate `edges` collection (`{ id, fromTaskId, toTaskId, type: "blocks" }`) so tasks can express execution blockers in addition to parent/subtask containment.
- Enables an "Actionable Next" filter showing only incomplete leaf tasks with zero unfinished blockers.

### B. Gemini LLM Integration (Future Phase)

Standard Google Sign-In OAuth cannot bill Gemini API usage to a user's personal consumer Google account. Three viable paths exist when ready:

- **BYOK (Bring Your Own Key):** Users paste their own free-tier Google AI Studio API key (stored locally or in `drive.appdata`). Zero cost, zero backend—best for developer/power users.
- **Firebase AI Logic (Proxy):** Client SDK backed by Firebase's proxy + App Check + per-user rate limits on the free Spark tier. Better UX for non-technical users.
- **Lightweight Serverless Proxy:** A free-tier edge function (e.g., Cloudflare Worker) if/when monetizing AI features.

**UX Direction:** Use Gemini structured outputs (JSON Schema) so the LLM proposes a reviewable diff (e.g., breaking a high-level goal into a prioritized subtree of subtasks, or suggesting due-date re-prioritization for overdue branches) that the user approves with one tap.

### C. Alternative Sync Backend (If Needed Later)

- **Firebase Auth + Firestore (Spark Free Tier):** Could be revisited later if automatic real-time multi-device sync and persistent login sessions become higher priority than user-owned `db.json` files.

### D. Public Distribution & OAuth Verification

- Start in Google Cloud Testing mode (up to 100 whitelisted test users, zero verification needed).
- Before opening to the public, complete basic brand verification (verified domain, landing page, privacy policy). Because `drive.file` / `drive.appdata` are non-sensitive scopes, no paid third-party security audit is required.

### E. Monetization Possibilities (Post-Validation)

- Keep the core task graph and list tracker free to maximize adoption and portfolio impact.
- **Potential paid tiers later:**
  - **AI Goal Decomposition / Smart Scheduling:** Subscription or credit pack once LLM usage scales past free tiers.
  - **One-Time Pro Unlock ($5–$15):** Power features like reusable project templates, recurring tasks, calendar/ICS export, or custom graph themes.
- **Payments:** Use a Merchant of Record (MoR) such as Polar, Paddle, or Stripe Managed Payments to handle global VAT/sales tax compliance automatically, paired with a single serverless webhook endpoint if needed.

## 8. Next Steps

1. **Data Model & Tree Engine:** Define the TypeScript interfaces, IndexedDB stores, `db.json` schema, derived visual-state selector, priority comparator, and post-merge cycle resolver.
2. **Sync & Badge UX:** Design the manual Google Drive sync flow, out-of-sync indicator states, and `412` conflict-handling behavior (reusable across both this app and the gym app).
3. **Tech Stack, Graph Renderer & MVP Plan:** Pick the frontend framework, styling approach, tree/graph rendering library (with mobile + desktop ergonomics), and IndexedDB wrapper, then break v1 into buildable milestones.
