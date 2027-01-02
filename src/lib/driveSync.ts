import type {
  DbSnapshot,
  ListBehaviorSettings,
  ListCollaborator,
  ListRole,
  SyncMeta,
  Task,
} from '../types/task';
import { generateId, mergeTaskSets, pruneOldTombstones } from './tree';
import { parseAndValidateSnapshotJson } from './validation';

/**
 * Non-sensitive Google Drive scopes:
 * - drive.appdata: hidden per-user app folder for personal lists
 * - drive.file: visible Drive files created by or explicitly opened with Taskigrafo (for shared lists)
 */
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const TASKIGRAFO_LIST_MIME_TYPE = 'application/vnd.taskigrafo.list+json';
const DB_FILENAME = 'db.json';
const TASKIGRAFO_DRIVE_FOLDER_NAME = 'Taskigrafo';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

export class DriveAccessRevokedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DriveAccessRevokedError';
  }
}

interface TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    include_granted_scopes?: boolean;
    callback: (response: {
      access_token?: string;
      error?: string;
      expires_in?: number;
      scope?: string;
    }) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => TokenClient;
  revoke: (token: string, done?: () => void) => void;
}

interface GapiGlobal {
  load: (module: string, options: { callback: () => void; onerror?: () => void }) => void;
}

interface PickerCallbackData {
  action: string;
  docs?: Array<{ id?: string; name?: string }>;
}

interface GooglePickerNamespace {
  Action: { PICKED: string; CANCEL: string };
  ViewId: { DOCS: string };
  DocsView: new (viewId?: string) => {
    setOwnedByMe: (owned: boolean) => unknown;
    setMimeTypes: (mimes: string) => unknown;
    setIncludeFolders: (include: boolean) => unknown;
    setLabel: (label: string) => unknown;
  };
  PickerBuilder: new () => {
    setTitle: (title: string) => unknown;
    addView: (view: unknown) => unknown;
    setOAuthToken: (token: string) => unknown;
    setDeveloperKey: (key: string) => unknown;
    setAppId?: (appId: string) => unknown;
    setOrigin?: (origin: string) => unknown;
    setCallback: (cb: (data: PickerCallbackData) => void) => unknown;
    build: () => { setVisible: (visible: boolean) => void };
  };
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
      picker?: GooglePickerNamespace;
    };
    gapi?: GapiGlobal;
  }
}

export function getGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
}

export function isGoogleSyncConfigured(): boolean {
  return getGoogleClientId().length > 0;
}

export function getGoogleApiKey(): string {
  return (import.meta.env.VITE_GOOGLE_API_KEY as string | undefined)?.trim() ?? '';
}

export function isGooglePickerConfigured(): boolean {
  return isGoogleSyncConfigured() && getGoogleApiKey().length > 0;
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GIS_LOAD_TIMEOUT_MS = 15_000;
let gisLoadPromise: Promise<void> | null = null;

/**
 * Lazy-load Google Identity Services (GIS) only on explicit user action.
 * Memoizes in-flight requests and clears the cached promise on error/timeout so retries work.
 */
export function loadGoogleIdentityServices(): Promise<void> {
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) {
    return gisLoadPromise;
  }

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.referrerPolicy = 'no-referrer';

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
    };

    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      gisLoadPromise = null;
      script.remove();
      reject(new Error(message));
    };

    const timer = window.setTimeout(() => {
      fail('Timed out loading Google Sign-In. Check your connection and try again.');
    }, GIS_LOAD_TIMEOUT_MS);

    script.onload = () => {
      if (settled) return;
      if (window.google?.accounts?.oauth2) {
        settled = true;
        cleanup();
        resolve();
      } else {
        fail('Google Sign-In loaded unexpectedly without OAuth support. Please try again.');
      }
    };

    script.onerror = () => {
      fail('Failed to load Google Sign-In. Check your connection or ad blocker and try again.');
    };

    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export interface AccessTokenResult {
  accessToken: string;
  expiresAt: number;
  scopes: string[];
}

export interface DriveUserProfile {
  email: string;
  name: string | null;
  picture: string | null;
}

function sanitizeGoogleAvatarUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (
      parsed.hostname !== 'googleusercontent.com' &&
      !parsed.hostname.endsWith('.googleusercontent.com')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Fetch the signed-in Google Drive user's display name, email, and avatar using
 * the existing `drive.appdata` scope (no extra OAuth scopes needed).
 */
export async function fetchDriveUserProfile(
  accessToken: string,
): Promise<DriveUserProfile | null> {
  try {
    const res = await fetch(
      'https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress,photoLink)',
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      user?: { displayName?: string; emailAddress?: string; photoLink?: string };
    };
    const email = data.user?.emailAddress?.trim();
    if (!email) return null;
    return {
      email,
      name: data.user?.displayName?.trim() || null,
      picture: sanitizeGoogleAvatarUrl(data.user?.photoLink),
    };
  } catch {
    return null;
  }
}

/**
 * Request an in-memory OAuth2 access token using Google Identity Services (GIS).
 * Pure SPAs receive a 1-hour token without refresh tokens; manual/auto sync handles expiry cleanly.
 * Pass `hint` (linked email) to pre-select the same Google account in the picker.
 */
export async function requestGoogleAccessToken(
  prompt: '' | 'consent' = '',
  hint?: string | null,
  scopes: string[] = [DRIVE_APPDATA_SCOPE],
): Promise<AccessTokenResult> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('Google Client ID is not configured (set VITE_GOOGLE_CLIENT_ID).');
  }

  await loadGoogleIdentityServices();

  return new Promise((resolve, reject) => {
    const oauth2 = window.google?.accounts?.oauth2;
    if (!oauth2) {
      reject(
        new Error(
          'Google Identity Services script is not loaded yet. Check your connection and try again.',
        ),
      );
      return;
    }

    const uniqueScopes = Array.from(new Set(scopes));
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: uniqueScopes.join(' '),
      include_granted_scopes: true,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error ?? 'Failed to acquire Google access token.'));
          return;
        }
        const expiresInMs = (response.expires_in ?? 3500) * 1000;
        const granted = response.scope
          ? response.scope.split(/\s+/).filter(Boolean)
          : uniqueScopes;
        resolve({
          accessToken: response.access_token,
          expiresAt: Date.now() + expiresInMs - 30_000,
          scopes: granted,
        });
      },
      error_callback: (err) => {
        reject(new Error(err.message ?? err.type ?? 'Google sign-in popup was closed or blocked.'));
      },
    });

    const reqConfig: { prompt?: string; hint?: string } = { prompt };
    if (hint) {
      reqConfig.hint = hint;
    }
    client.requestAccessToken(reqConfig);
  });
}

export function revokeGoogleAccessToken(accessToken: string): void {
  try {
    window.google?.accounts?.oauth2?.revoke(accessToken);
  } catch {
    // Best-effort revoke
  }
}

export interface DriveFileEntry {
  id: string;
  name: string;
  modifiedTime?: string;
}

export function getDriveFilenameForList(listId: string): string {
  return listId === 'default' ? DB_FILENAME : `list-${listId}.json`;
}

export async function listRemoteAppDataFiles(accessToken: string): Promise<DriveFileEntry[]> {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: "trashed = false and mimeType = 'application/json'",
    orderBy: 'modifiedTime desc',
    fields: 'files(id, name, modifiedTime)',
    pageSize: '100',
  });

  const res = await fetch(`${DRIVE_FILES_API}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new Error(`Drive list failed (${res.status}).`);
  }

  const data = (await res.json()) as { files?: DriveFileEntry[] };
  return data.files ?? [];
}

export async function deleteRemoteDbFile(accessToken: string, fileId: string): Promise<void> {
  const res = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok && res.status !== 404) {
    throw new Error(`Drive delete failed (${res.status}).`);
  }
}

async function findRemoteDbFile(
  accessToken: string,
  filename: string = DB_FILENAME,
): Promise<DriveFileEntry | null> {
  const escaped = filename.replace(/'/g, "\\'");
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name = '${escaped}' and trashed = false`,
    orderBy: 'modifiedTime desc',
    fields: 'files(id, name, modifiedTime)',
    pageSize: '5',
  });

  const res = await fetch(`${DRIVE_FILES_API}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    throw new Error(`Drive search failed (${res.status}).`);
  }

  const data = (await res.json()) as { files?: DriveFileEntry[] };
  return data.files?.[0] ?? null;
}

type DownloadResult =
  | { notModified: true }
  | { notModified: false; snapshot: DbSnapshot; etag: string | null };

async function downloadRemoteDbFile(
  accessToken: string,
  fileId: string,
  ifNoneMatch?: string | null,
): Promise<DownloadResult> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };
  if (ifNoneMatch) {
    headers['If-None-Match'] = ifNoneMatch;
  }

  const res = await fetch(`${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media`, {
    headers,
  });

  if (res.status === 304) {
    return { notModified: true };
  }

  if (!res.ok) {
    if (res.status === 403 || res.status === 404) {
      throw new DriveAccessRevokedError(
        'Previously linked Drive file was not found or access was revoked.',
      );
    }
    throw new Error(`Drive download failed (${res.status}).`);
  }

  const etag = res.headers.get('ETag');
  const rawText = await res.text();
  const { snapshot } = parseAndValidateSnapshotJson(rawText);

  return {
    notModified: false,
    snapshot,
    etag,
  };
}

async function createRemoteDbFile(
  accessToken: string,
  snapshot: DbSnapshot,
  filename: string = DB_FILENAME,
  parentFolderId: string = 'appDataFolder',
  mimeType: string = 'application/json',
): Promise<{ fileId: string; etag: string | null }> {
  const metadata = {
    name: filename,
    parents: [parentFolderId],
    mimeType,
  };
  const metadataJson = JSON.stringify(metadata);
  const snapshotJson = JSON.stringify(snapshot);
  let boundary = `taskgraph_boundary_${generateId()}`;
  while (metadataJson.includes(boundary) || snapshotJson.includes(boundary)) {
    boundary = `taskgraph_boundary_${generateId()}`;
  }

  const body =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${metadataJson}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}; charset=UTF-8\r\n\r\n` +
    `${snapshotJson}\r\n` +
    `--${boundary}--`;

  const res = await fetch(`${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  });

  if (!res.ok) {
    throw new Error(`Drive create failed (${res.status}).`);
  }

  const data = (await res.json()) as { id: string };
  return { fileId: data.id, etag: res.headers.get('ETag') };
}

type UpdateResult =
  | { ok: true; etag: string | null }
  | { ok: false; preconditionFailed: true };

async function updateRemoteDbFile(
  accessToken: string,
  fileId: string,
  snapshot: DbSnapshot,
  etag: string | null,
  mimeType: string = 'application/json',
): Promise<UpdateResult> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': `${mimeType}; charset=UTF-8`,
  };
  if (etag) {
    headers['If-Match'] = etag;
  }

  const res = await fetch(`${DRIVE_UPLOAD_API}/${encodeURIComponent(fileId)}?uploadType=media`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(snapshot),
  });

  if (res.status === 412) {
    return { ok: false, preconditionFailed: true };
  }

  if (!res.ok) {
    throw new Error(`Drive update failed (${res.status}).`);
  }

  return { ok: true, etag: res.headers.get('ETag') };
}

export interface SyncOutcome {
  tasks: Task[];
  metaPatch: Partial<SyncMeta>;
  cyclesBroken: number;
  orphansPromoted: number;
  conflictsResolved: number;
  direction: 'created' | 'merged' | 'pushed' | 'unchanged';
  /** True when the remote snapshot introduced differences relative to localTasks */
  remoteChanged: boolean;
  /** Optional list name carried inside the remote snapshot */
  remoteListName?: string;
  /** Optional per-list behavior settings carried inside the remote snapshot */
  remoteListSettings?: ListBehaviorSettings;
}

export interface SyncOptions {
  /**
   * When true (idle background poll with no local edits), sends If-None-Match so
   * Drive can respond 304 Not Modified without downloading or re-uploading db.json.
   */
  skipUploadIfUnchanged?: boolean;
  /** Override Drive filename (defaults to db.json for the default Personal list) */
  filename?: string;
  listId?: string;
  listName?: string;
  listSettings?: ListBehaviorSettings;
  /** Whether the local user owns this list (only owners overwrite remote listSettings) */
  isOwner?: boolean;
  /** When true (viewer on a shared list), pull only and never attempt PATCH */
  readOnly?: boolean;
  /** Storage location: hidden appDataFolder (default) or visible Drive (shared lists) */
  space?: 'appDataFolder' | 'drive';
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function tasksSemanticallyEqual(a: Task, b: Task): boolean {
  return (
    a.id === b.id &&
    (a.parentId ?? null) === (b.parentId ?? null) &&
    a.title === b.title &&
    (a.notes ?? '') === (b.notes ?? '') &&
    a.completed === b.completed &&
    a.priority === b.priority &&
    (a.dueDate ?? null) === (b.dueDate ?? null) &&
    (a.assigneeEmail ?? null) === (b.assigneeEmail ?? null) &&
    (a.sortOrder ?? null) === (b.sortOrder ?? null) &&
    (a.completedAt ?? null) === (b.completedAt ?? null) &&
    (a.archivedAt ?? null) === (b.archivedAt ?? null) &&
    (a.deletedAt ?? null) === (b.deletedAt ?? null) &&
    a.updatedAt === b.updatedAt
  );
}

function tasksDiffer(a: Task[], b: Task[]): boolean {
  if (a.length !== b.length) return true;
  const byId = new Map(a.map((t) => [t.id, t]));
  for (const t of b) {
    const prev = byId.get(t.id);
    if (!prev || !tasksSemanticallyEqual(prev, t)) return true;
  }
  return false;
}

/**
 * Perform a Google Drive sync using appDataFolder + ETag / If-Match concurrency control.
 * If a 412 Precondition Failed occurs during PATCH, automatically re-downloads remote JSON,
 * merges via deterministic LWW + cycle breaker + orphan guard, and retries up to 3 times with jitter.
 */
export async function syncWithGoogleDrive(
  accessToken: string,
  localTasks: Task[],
  syncMeta: Pick<SyncMeta, 'driveFileId' | 'driveEtag'>,
  options: SyncOptions = {},
): Promise<SyncOutcome> {
  const filename = options.filename ?? DB_FILENAME;
  const space = options.space ?? 'appDataFolder';
  const mimeType = space === 'drive' ? TASKIGRAFO_LIST_MIME_TYPE : 'application/json';
  let fileId = syncMeta.driveFileId;

  if (!fileId && space === 'appDataFolder') {
    const existing = await findRemoteDbFile(accessToken, filename);
    if (existing) {
      fileId = existing.id;
    }
  }

  // Case 1: No remote file yet — create it
  if (!fileId) {
    if (options.readOnly) {
      throw new DriveAccessRevokedError('Shared list file is missing.');
    }
    const pruned = pruneOldTombstones(localTasks);
    const snapshot: DbSnapshot = {
      version: 1,
      ...(options.listId ? { listId: options.listId } : {}),
      ...(options.listName ? { listName: options.listName } : {}),
      ...(options.listSettings ? { listSettings: options.listSettings } : {}),
      exportedAt: Date.now(),
      tasks: pruned,
    };
    const parentFolder =
      space === 'drive' ? await ensureTaskigrafoDriveFolder(accessToken) : 'appDataFolder';
    const created = await createRemoteDbFile(accessToken, snapshot, filename, parentFolder, mimeType);
    return {
      tasks: pruned,
      metaPatch: {
        driveFileId: created.fileId,
        driveEtag: created.etag,
        lastSyncedAt: Date.now(),
        lastError: null,
      },
      cyclesBroken: 0,
      orphansPromoted: 0,
      conflictsResolved: 0,
      direction: 'created',
      remoteChanged: false,
    };
  }

  // Case 2: Fetch remote file (with optional If-None-Match for lightweight idle polling)
  const conditionalEtag =
    options.skipUploadIfUnchanged || options.readOnly ? syncMeta.driveEtag : null;
  const remote = await downloadRemoteDbFile(accessToken, fileId, conditionalEtag);

  if (remote.notModified) {
    return {
      tasks: localTasks,
      metaPatch: {
        driveFileId: fileId,
        lastSyncedAt: Date.now(),
        lastError: null,
      },
      cyclesBroken: 0,
      orphansPromoted: 0,
      conflictsResolved: 0,
      direction: 'unchanged',
      remoteChanged: false,
    };
  }

  const firstMerge = mergeTaskSets(localTasks, remote.snapshot.tasks);
  const prunedMerged = pruneOldTombstones(firstMerge.merged);
  const remoteListName = remote.snapshot.listName;
  const remoteListSettings = remote.snapshot.listSettings;

  // Read-only viewers (or idle pulls with no diffs) never attempt PATCH
  if (
    options.readOnly ||
    (options.skipUploadIfUnchanged &&
      firstMerge.cyclesBroken === 0 &&
      firstMerge.orphansPromoted === 0 &&
      !tasksDiffer(prunedMerged, remote.snapshot.tasks))
  ) {
    return {
      tasks: options.readOnly ? pruneOldTombstones(remote.snapshot.tasks) : prunedMerged,
      metaPatch: {
        driveFileId: fileId,
        driveEtag: remote.etag,
        lastSyncedAt: Date.now(),
        lastError: null,
      },
      cyclesBroken: options.readOnly ? 0 : firstMerge.cyclesBroken,
      orphansPromoted: options.readOnly ? 0 : firstMerge.orphansPromoted,
      conflictsResolved: options.readOnly ? 0 : firstMerge.conflictsResolved,
      direction: 'merged',
      remoteChanged: tasksDiffer(
        localTasks,
        options.readOnly ? pruneOldTombstones(remote.snapshot.tasks) : prunedMerged,
      ),
      remoteListName,
      remoteListSettings,
    };
  }

  let currentMerged = prunedMerged;
  let currentEtag = remote.etag;
  let totalCyclesBroken = firstMerge.cyclesBroken;
  let totalOrphansPromoted = firstMerge.orphansPromoted;
  let totalConflictsResolved = firstMerge.conflictsResolved;
  let latestRemoteListName = remoteListName;
  let latestRemoteListSettings = remoteListSettings;

  const MAX_PRECONDITION_RETRIES = 3;
  for (let attempt = 0; attempt <= MAX_PRECONDITION_RETRIES; attempt += 1) {
    const effectiveListSettings =
      options.isOwner === false
        ? (latestRemoteListSettings ?? options.listSettings)
        : (options.listSettings ?? latestRemoteListSettings);
    const snapshot: DbSnapshot = {
      version: 1,
      ...(options.listId ? { listId: options.listId } : {}),
      ...(options.listName ? { listName: options.listName } : {}),
      ...(effectiveListSettings ? { listSettings: effectiveListSettings } : {}),
      exportedAt: Date.now(),
      tasks: currentMerged,
    };

    const updateRes = await updateRemoteDbFile(accessToken, fileId, snapshot, currentEtag, mimeType);
    if (updateRes.ok) {
      return {
        tasks: currentMerged,
        metaPatch: {
          driveFileId: fileId,
          driveEtag: updateRes.etag,
          lastSyncedAt: Date.now(),
          lastError: null,
        },
        cyclesBroken: totalCyclesBroken,
        orphansPromoted: totalOrphansPromoted,
        conflictsResolved: totalConflictsResolved,
        direction: attempt > 0 || remote.snapshot.tasks.length > 0 ? 'merged' : 'pushed',
        remoteChanged: tasksDiffer(localTasks, currentMerged),
        remoteListName: latestRemoteListName,
        remoteListSettings: latestRemoteListSettings,
      };
    }

    if (attempt === MAX_PRECONDITION_RETRIES) {
      throw new Error('Drive file changed concurrently several times. Please retry sync in a moment.');
    }

    // 412 Precondition Failed — brief jittered backoff, refetch, re-merge, and retry
    await sleepMs(200 + Math.floor(Math.random() * 400));
    const retryRemote = await downloadRemoteDbFile(accessToken, fileId);
    if (retryRemote.notModified) {
      throw new Error('Unexpected 304 response during conflict retry.');
    }
    const retryMerge = mergeTaskSets(currentMerged, retryRemote.snapshot.tasks);
    currentMerged = pruneOldTombstones(retryMerge.merged);
    currentEtag = retryRemote.etag;
    totalCyclesBroken += retryMerge.cyclesBroken;
    totalOrphansPromoted += retryMerge.orphansPromoted;
    totalConflictsResolved += retryMerge.conflictsResolved;
    if (retryRemote.snapshot.listName) {
      latestRemoteListName = retryRemote.snapshot.listName;
    }
    if (retryRemote.snapshot.listSettings) {
      latestRemoteListSettings = retryRemote.snapshot.listSettings;
    }
  }

  throw new Error('Google Drive sync failed unexpectedly.');
}

// ============================================================================
// Phase 2: Shared Drive Lists (`drive.file`), Permissions & Google Picker
// ============================================================================

export function buildSharedDriveFilename(listName: string): string {
  const safe = listName
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .slice(0, 60);
  return `${safe || 'Shared List'}.taskigrafo`;
}

/**
 * Find or create a dedicated "Taskigrafo" folder in the user's Google Drive
 * so shared list files stay neatly organized.
 */
async function ensureTaskigrafoDriveFolder(accessToken: string): Promise<string> {
  const params = new URLSearchParams({
    spaces: 'drive',
    q: `mimeType = 'application/vnd.google-apps.folder' and name = '${TASKIGRAFO_DRIVE_FOLDER_NAME}' and trashed = false`,
    fields: 'files(id, name)',
    pageSize: '5',
  });
  const searchRes = await fetch(`${DRIVE_FILES_API}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (searchRes.ok) {
    const data = (await searchRes.json()) as { files?: { id: string }[] };
    if (data.files?.[0]?.id) {
      return data.files[0].id;
    }
  }

  const createRes = await fetch(`${DRIVE_FILES_API}?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      name: TASKIGRAFO_DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Could not create Taskigrafo folder in Drive (${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function createSharedDriveListFile(
  accessToken: string,
  snapshot: DbSnapshot,
  listName: string,
): Promise<{ fileId: string; etag: string | null }> {
  const folderId = await ensureTaskigrafoDriveFolder(accessToken);
  return createRemoteDbFile(
    accessToken,
    snapshot,
    buildSharedDriveFilename(listName),
    folderId,
    TASKIGRAFO_LIST_MIME_TYPE,
  );
}

export async function shareDriveFileWithEmail(
  accessToken: string,
  fileId: string,
  emailAddress: string,
  role: 'writer' | 'reader' = 'writer',
): Promise<void> {
  const res = await fetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=true`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        type: 'user',
        role,
        emailAddress: emailAddress.trim().toLowerCase(),
      }),
    },
  );
  if (!res.ok) {
    throw new Error(`Could not share with ${emailAddress} (HTTP ${res.status}).`);
  }
}

export async function removeDriveFilePermission(
  accessToken: string,
  fileId: string,
  permissionId: string,
): Promise<void> {
  const res = await fetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`Could not remove collaborator (HTTP ${res.status}).`);
  }
}

export interface DriveFileAccessInfo {
  name: string;
  canEdit: boolean;
  myRole: ListRole;
  collaborators: ListCollaborator[];
}

function mapDrivePermissionRole(raw?: string): ListRole {
  if (raw === 'owner') return 'owner';
  if (raw === 'writer' || raw === 'organizer' || raw === 'fileOrganizer') return 'writer';
  return 'reader';
}

/**
 * Fetch collaborator permissions and edit capability for a shared Drive file.
 * Collaborator metadata is kept in memory / local IndexedDB only (never written to db.json).
 */
export async function fetchDriveFileAccess(
  accessToken: string,
  fileId: string,
  myEmail?: string | null,
): Promise<DriveFileAccessInfo> {
  const fields =
    'id,name,capabilities(canEdit),permissions(id,emailAddress,displayName,photoLink,role,type)';
  const res = await fetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(fields)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );

  if (res.status === 403 || res.status === 404) {
    throw new DriveAccessRevokedError(
      'Shared list is no longer accessible (it may have been unshared or deleted by the owner).',
    );
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch shared list info (${res.status}).`);
  }

  const data = (await res.json()) as {
    name?: string;
    capabilities?: { canEdit?: boolean };
    permissions?: Array<{
      id?: string;
      emailAddress?: string;
      displayName?: string;
      photoLink?: string;
      role?: string;
      type?: string;
    }>;
  };

  const collaborators: ListCollaborator[] = [];
  let myRole: ListRole = data.capabilities?.canEdit ? 'writer' : 'reader';
  const normalizedMe = myEmail?.trim().toLowerCase();

  for (const p of data.permissions ?? []) {
    if (p.type !== 'user' || !p.emailAddress) continue;
    const email = p.emailAddress.trim().toLowerCase();
    const mappedRole = mapDrivePermissionRole(p.role);
    collaborators.push({
      permissionId: p.id,
      email,
      name: p.displayName?.trim() || null,
      picture: sanitizeGoogleAvatarUrl(p.photoLink),
      role: mappedRole,
    });
    if (normalizedMe && email === normalizedMe) {
      myRole = mappedRole;
    }
  }

  const canEdit = Boolean(data.capabilities?.canEdit) && myRole !== 'reader';
  return {
    name: data.name ?? 'Shared List',
    canEdit,
    myRole: canEdit ? myRole : 'reader',
    collaborators,
  };
}

const GAPI_SCRIPT_SRC = 'https://apis.google.com/js/api.js';
let pickerLoadPromise: Promise<void> | null = null;

function loadGooglePickerApi(): Promise<void> {
  if (window.google?.picker) return Promise.resolve();
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const loadModule = () => {
      if (!window.gapi) {
        pickerLoadPromise = null;
        reject(new Error('Google API script loaded without gapi support.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          pickerLoadPromise = null;
          reject(new Error('Failed to initialize Google Picker module.'));
        },
      });
    };

    if (window.gapi) {
      loadModule();
      return;
    }

    const script = document.createElement('script');
    script.src = GAPI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.referrerPolicy = 'strict-origin-when-cross-origin';

    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      pickerLoadPromise = null;
      script.remove();
      reject(new Error('Timed out loading Google Picker.'));
    }, GIS_LOAD_TIMEOUT_MS);

    script.onload = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      loadModule();
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      pickerLoadPromise = null;
      script.remove();
      reject(new Error('Failed to load Google Picker. Check your connection or ad blocker.'));
    };

    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

/**
 * Open the Google Picker popup so an invited collaborator can select a shared Taskigrafo
 * JSON file once, granting `drive.file` access to that file ID.
 */
export async function openGoogleDrivePicker(
  accessToken: string,
): Promise<{ fileId: string; name: string } | null> {
  const apiKey = getGoogleApiKey();
  if (!apiKey) {
    throw new Error(
      'Google Picker is not configured yet (set VITE_GOOGLE_API_KEY with Google Picker API enabled).',
    );
  }

  await loadGooglePickerApi();
  const pickerNs = window.google?.picker;
  if (!pickerNs) {
    throw new Error('Google Picker is unavailable.');
  }

  return new Promise((resolve) => {
    const sharedView = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
    sharedView.setOwnedByMe(false);
    sharedView.setMimeTypes(TASKIGRAFO_LIST_MIME_TYPE);
    sharedView.setIncludeFolders(false);
    sharedView.setLabel('Shared with me');

    const myDriveView = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
    myDriveView.setOwnedByMe(true);
    myDriveView.setMimeTypes(TASKIGRAFO_LIST_MIME_TYPE);
    myDriveView.setIncludeFolders(true);
    myDriveView.setLabel('My Drive');

    const builder = new pickerNs.PickerBuilder();
    builder.setTitle('Select a shared Taskigrafo list (.taskigrafo)');
    builder.addView(sharedView);
    builder.addView(myDriveView);
    builder.setOAuthToken(accessToken);
    builder.setDeveloperKey(apiKey);
    // Pass numeric Google Cloud Project ID (prefix of OAuth Client ID) + origin
    // so Picker validates HTTP-referrer restrictions and grants drive.file access reliably.
    const appIdMatch = /^(\d+)-/.exec(getGoogleClientId());
    if (appIdMatch && typeof builder.setAppId === 'function') {
      builder.setAppId(appIdMatch[1]);
    }
    if (typeof builder.setOrigin === 'function') {
      builder.setOrigin(window.location.origin);
    }
    builder.setCallback((data) => {
      if (data.action === pickerNs.Action.PICKED && data.docs?.[0]?.id) {
        resolve({
          fileId: data.docs[0].id,
          name: data.docs[0].name ?? 'Shared List',
        });
      } else if (data.action === pickerNs.Action.CANCEL) {
        resolve(null);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}
