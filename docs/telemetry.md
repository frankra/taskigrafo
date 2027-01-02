# Taskigrafo Telemetry & Product Metrics (GoatCounter)

Taskigrafo uses [GoatCounter](https://www.goatcounter.com/) (EU/Germany-hosted, cookieless analytics) to collect strictly aggregated, anonymous pageview and feature-usage counts.

This document is the source of truth for **how GoatCounter is wired**, **what events are instrumented**, and **why each metric exists**.

---

## 1. How It Works

* **Script embed:** Loaded asynchronously in `index.html` via:
  ```html
  <script data-goatcounter="https://taskigrafo.goatcounter.com/count"
          async src="//gc.zgo.at/count.js"></script>
  ```
* **Event helper:** All custom events go through `trackEvent(path, options?)` in `src/lib/telemetry.ts`, which calls:
  ```ts
  window.goatcounter?.count({
    path,
    title: TELEMETRY_EVENTS[path],
    event: true,
  });
  ```
* **Offline & ad-blocker resilience:** If the user is offline, running on localhost, or blocking `gc.zgo.at`, `trackEvent()` silently no-ops and never throws or queues data in local storage.
* **Startup retry:** Startup-only events (`pwa/launch-standalone`) pass `{ retryOnLoad: true }` so they still fire if `count.js` finishes loading slightly after initial React mount.

---

## 2. Privacy, GDPR & Quota Guardrails

1. **Zero PII or user content:** Only fixed, compile-time-typed event paths from `TELEMETRY_EVENTS` are sent. Task titles, notes, URLs, list names, collaborator emails, and Google account info are **never** included.
2. **Zero cookies or client storage:** GoatCounter sets no cookies and writes nothing to `localStorage` or `IndexedDB`.
3. **No high-frequency noise (free-tier quota hygiene):** Background 10-second auto-sync polls, search keystrokes, hover events, drag frames, theme toggles, and undo/redo actions are intentionally **not** tracked to keep metrics meaningful and stay well within GoatCounter's 100k hits/month free tier.
4. **Disclosure:** All telemetry behavior is disclosed in `public/privacy.html` (Section 3) and allowed by the production CSP in `vite.config.ts`.

---

## 3. Instrumented Events Reference

### Core Task Engagement
*Answers: Are users actually using Taskigrafo's hierarchical tree, Graph vs. List views, Markdown notes, and archived task reuse?*

| Event Path | Dashboard Title | Trigger | Metric Purpose |
|---|---|---|---|
| `task/created/graph/root` | Task created (Graph · root) | Creating a root task while in Graph view | Measures Graph view creation volume for top-level tasks |
| `task/created/graph/subtask` | Task created (Graph · subtask) | Creating a subtask while in Graph view | Measures hierarchical depth adoption in Graph view |
| `task/created/list/root` | Task created (List · root) | Creating a root task while in List view | Measures List view creation volume for top-level tasks |
| `task/created/list/subtask` | Task created (List · subtask) | Creating a subtask while in List view | Measures hierarchical depth adoption in List view (including `Shift+Enter`) |
| `task/completed` | Task completed | Marking a task completed | Tracks core daily/weekly task completion velocity |
| `task/reopened-archived` | Archived task reopened & reused | Selecting an archived suggestion to reopen & reuse | Measures adoption of the **Reuse archived tasks** workflow |
| `task/reparented/graph` | Task reparented (Graph drag & drop) | Dragging a task onto a new parent or root column in Graph view | Measures Graph drag-and-drop hierarchy reorganization |
| `task/reparented/list` | Task reparented (List drag & drop) | Dragging a task to a new parent or root in List view | Measures List drag-and-drop hierarchy reorganization |
| `task/deleted/single` | Task deleted (single) | Deleting a leaf task (no subtasks) | Tracks normal task deletion volume |
| `task/deleted/promote` | Parent task deleted (promote subtasks) | Deleting a parent task and promoting its subtasks | Shows how often users keep subtasks when removing a parent |
| `task/deleted/cascade` | Parent task deleted (cascade subtree) | Deleting a parent task and its entire subtree | Shows how often users wipe whole subtrees |
| `task/notes-with-markdown` | Task saved with Markdown links/images | Creating or editing a task whose notes contain Markdown links or images | Measures adoption of rich Markdown notes |

### Multi-List & Collaboration
*Answers: Do users organize work across multiple lists, and is the shared-list viral loop working?*

| Event Path | Dashboard Title | Trigger | Metric Purpose |
|---|---|---|---|
| `list/created/personal` | Personal list created | Creating a new private list | Tracks multi-list adoption beyond the default Personal list |
| `list/created/shared` | Shared Drive list created | Creating a new shared Google Drive list | Tracks demand for collaborative lists |
| `list/shared-invite` | Collaborator invited to list | Owner shares a list with one or more emails | Top-of-funnel viral growth metric (invitations sent) |
| `list/joined-shared` | Joined shared list via Picker | User joins a shared list via Google Drive Picker | Viral conversion metric (collaborators successfully onboarding) |
| `list/switched` | Switched active list | Switching to a different list in the List Switcher | Measures active multi-list usage |
| `list/behavior/subtask-archive-on` | Enabled auto-archive subtasks (list) | Owner creates a list with or turns on **Auto-archive completed subtasks** | Measures adoption of per-list subtask auto-archiving |
| `list/behavior/reuse-archived-on` | Enabled reuse archived tasks (list) | Owner creates a list with or turns on **Reuse archived tasks** | Measures adoption of per-list archived-task reuse |

### Cloud Sync & Data Portability
*Answers: Do users trust and adopt Google Drive sync or prefer local JSON backups?*

| Event Path | Dashboard Title | Trigger | Metric Purpose |
|---|---|---|---|
| `sync/connected` | Connected Google Drive sync | User signs in and links Google Drive | Measures cloud sync opt-in rate |
| `sync/disconnected` | Disconnected Google Drive sync | User clicks Disconnect in Settings / Sync Session | Measures cloud sync churn |
| `sync/manual` | Manual Google Drive sync | User explicitly clicks **Sync Now** or the Sync badge | Tracks intentional manual syncs (excludes 10s background polls) |
| `backup/exported` | Exported local JSON backup | User downloads a local JSON snapshot | Measures local-only backup usage |
| `backup/imported` | Imported local JSON backup | User imports a local JSON snapshot | Measures backup restore / device migration usage |

### PWA Adoption & Views
*Answers: Are users installing Taskigrafo as a PWA, and which view do they prefer?*

| Event Path | Dashboard Title | Trigger | Metric Purpose |
|---|---|---|---|
| `pwa/installed` | PWA installed | Browser fires `window` `appinstalled` event | Tracks actual PWA installations |
| `pwa/launch-standalone` | Launched as installed PWA | App boots in `display-mode: standalone` (once per session) | Measures active sessions from installed PWAs vs. browser tabs |
| `view/switched/graph` | Switched to Graph view | User switches from List to Graph view | Measures Graph view preference |
| `view/switched/list` | Switched to List view | User switches from Graph to List view | Measures List view preference |

---

## 4. Adding a New Event

1. Add the new `path: 'Human-readable title'` entry to `TELEMETRY_EVENTS` in `src/lib/telemetry.ts`.
2. Call `trackEvent('your/event/path')` at the user-initiated action site.
3. Never pass dynamic user strings (titles, IDs, emails, list names) in the path.
4. Document the new event path, trigger, and purpose in the table above.
