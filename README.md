# Taskigrafo — Hierarchical Todo PWA

A fast, tactile, offline-first hierarchical todo Progressive Web App (PWA) built with React, TypeScript, and IndexedDB. Organize tasks as an infinitely nestable interactive **Graph View** alongside a priority-sorted, drag-and-drop **List View**, with optional user-owned **Google Drive** sync.

---

## Features

- **Infinite Task Hierarchy:** Nest subtasks arbitrarily deep with cycle prevention and safe subtree deletion (promote children or cascade delete).
- **Dual Synchronized Views:**
  - **Graph View:** Pan, wheel/pinch zoom, and inspect your full task tree with crisp vector edges.
  - **List View:** Keyboard-navigable hierarchical outliner with pointer drag-and-drop reordering and reparenting.
- **Non-Destructive Completion States:** Completing a parent marks undone subtasks as implicitly closed (amber strikethrough) without overwriting their underlying completion state; explicitly completed tasks stay green, and overdue tasks highlight in red.
- **Deterministic Priority Sorting:** Both views sort siblings consistently by priority (`High > Medium > Low > None`), due date, and creation time.
- **Offline-First & Installable PWA:** Persists locally in `IndexedDB` (`idb`) with Workbox Service Worker caching and local JSON backup export/import.
- **Optional Google Drive Sync:** User-owned cloud persistence via `db.json` inside the hidden Google Drive `appDataFolder` (`drive.appdata` scope), featuring LWW conflict merging, orphan guards, cycle breaking, and scrubbed soft-delete tombstones.
- **Privacy by Design:** Zero operator backend, zero analytics/cookies in v1, lazy-loaded Google Identity Services (zero third-party requests in local-only mode), strict production CSP, and short-lived (~1h) `drive.appdata` tokens cleared on expiry or Disconnect.

---

## Tech Stack

- **UI & Framework:** React 19, TypeScript 5, Tailwind CSS 4, `lucide-react`
- **Build & PWA:** Vite 6, `vite-plugin-pwa` (Workbox)
- **Local Storage:** IndexedDB via `idb`
- **Testing:** Vitest

---

## Developer Setup

### Prerequisites

- **Node.js** 20+ and **npm** 10+
- **Git**

### 1. Clone & Install

```bash
git clone https://github.com/frankra/todo.git
cd todo
npm install
```

### 2. Run Locally (Local-Only Mode)

The app works 100% locally with no environment variables or cloud credentials required:

```bash
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

### 3. Optional: Enable Google Drive Sync in Development

To test Google Drive sync locally:

1. Copy `.env.example` to `.env.local` (ignored by Git):
   ```bash
   cp .env.example .env.local
   ```
2. In [Google Cloud Console](https://console.cloud.google.com/):
   - Create or select a project and enable the **Google Drive API**.
   - Configure the **OAuth Consent Screen** (Testing mode allows up to 100 whitelisted test users without verification) and add the non-sensitive scope:
     `https://www.googleapis.com/auth/drive.appdata`
   - Create an **OAuth 2.0 Client ID** (Application type: **Web application**).
   - Add your dev origin (e.g., `http://localhost:5173`) under **Authorized JavaScript origins**.
3. Paste the Client ID into `.env.local`:
   ```env
   VITE_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   ```
4. Restart `npm run dev`.

> **Note:** For browser SPAs, the Google OAuth Client ID is public and protected by Authorized JavaScript Origins—never put client secrets or private API keys in `VITE_*` variables.

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite development server with HMR |
| `npm test` | Run unit tests once (`vitest run`) |
| `npm run test:watch` | Run Vitest in watch mode |
| `npm run build` | Type-check (`tsc -b`) and build production PWA into `dist/` |
| `npm run preview` | Preview the production `dist/` build locally |

---

## Project Structure

```text
public/
  icon.svg              # App icon
  privacy.html          # Static Privacy Policy (served directly, excluded from SPA fallback)
  theme-init.js         # Synchronous dark-theme initializer (avoids CSP 'unsafe-inline')
src/
  App.tsx               # Root layout, modal coordination, and toasts
  main.tsx              # React entry point wrapped in ErrorBoundary
  components/
    GraphView.tsx       # Interactive pan/zoom horizontal tree canvas
    ListView.tsx        # Keyboard & drag-and-drop hierarchical outliner
    Header.tsx          # Navigation, search filter, and sync badge
    TaskModal.tsx       # Create / edit task dialog
    DeleteModal.tsx     # Subtree delete strategy dialog (promote vs. cascade)
    SettingsModal.tsx   # Appearance, Drive sync config, JSON backup, danger zone
    SyncSessionModal.tsx# Google Drive session & pre-sync disclosure dialog
    SyncBadge.tsx       # Live sync status indicator & account tooltip
    ErrorBoundary.tsx   # Render crash recovery UI with raw IndexedDB dump/reset
  hooks/
    useTaskStore.ts     # IndexedDB state, CRUD, tombstones, undo, and Drive auto-sync
  lib/
    db.ts               # IndexedDB schema & persistence helpers
    driveSync.ts        # Lazy-loaded GIS auth, Drive appDataFolder REST calls, ETag/If-Match
    tree.ts             # Deterministic sorting, visual states, LWW merge, cycle & orphan guards
    validation.ts       # Strict JSON/Drive snapshot schema validation & sanitization
    seed.ts             # Starter sample task tree
    telemetry.ts        # Phase 2 telemetry placeholder (no-op in v1)
  types/
    task.ts             # Core TypeScript domain models
```

---

## Contributing

Contributions, bug reports, and feature ideas are welcome!

### Workflow

1. **Fork** the repository and create a feature branch from `main`:
   ```bash
   git checkout -b feat/your-feature-name
   ```
2. **Keep changes focused and tested:**
   - Add or update unit tests in `src/lib/*.test.ts` when changing tree logic, merging, or validation.
   - Verify both tests and the production build pass before opening a pull request:
     ```bash
     npm test
     npm run build
     ```
3. **Follow the project's security & privacy guardrails:**
   - **Zero unsolicited third-party requests:** Never load external scripts, fonts, or trackers on initial page load; external services (like Google Identity Services) must load only on explicit user action.
   - **Validate untrusted input:** All imported JSON files and remote Drive snapshots must pass through `src/lib/validation.ts`.
   - **Preserve tree invariants & avoid recursion DoS:** Keep tree traversals iterative (or depth-guarded) with `visited` cycle guards.
   - **Keep CSP strict:** Do not introduce inline scripts in `index.html` or `dangerouslySetInnerHTML`.
4. **Open a Pull Request** describing the motivation, behavior changes, and how you verified them.

Per Section 5 of the Apache License 2.0, any contribution intentionally submitted for inclusion in this repository is licensed under the Apache License 2.0 without additional terms.

---

## Privacy

See [public/privacy.html](./public/privacy.html) for details on local browser storage, static hosting logs, and optional Google Drive `appDataFolder` permissions.

---

## License & Attribution

This project is licensed under the **Apache License 2.0** — see the [LICENSE](./LICENSE) and [NOTICE](./NOTICE) files for full details.

You are free to clone, use, modify, and distribute this software (including for commercial use), provided that you:
1. Include a copy of the [LICENSE](./LICENSE) in your distribution,
2. Preserve all copyright notices and include the attribution from the [NOTICE](./NOTICE) file (crediting **Rafael Frank** and `https://github.com/frankra/todo`), and
3. State any significant changes made to modified files.

Third-party dependencies (React, Vite, Tailwind CSS, Lucide Icons, `idb`, Workbox, etc.) remain subject to their respective open-source licenses in `package.json`.
