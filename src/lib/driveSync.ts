import type { DbSnapshot, SyncMeta, Task } from '../types/task';
import { generateId, mergeTaskSets, pruneOldTombstones } from './tree';
import { parseAndValidateSnapshotJson } from './validation';

/**
 * Non-sensitive Google Drive scope storing db.json in the hidden appDataFolder.
 * Chosen to avoid cluttering the user's Drive and avoid paid security audits.
 */
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const DB_FILENAME = 'db.json';
const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

interface TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; hint?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: { access_token?: string; error?: string; expires_in?: number }) => void;
    error_callback?: (err: { type?: string; message?: string }) => void;
  }) => TokenClient;
  revoke: (token: string, done?: () => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: GoogleAccountsOAuth2;
      };
    };
  }
}

export function getGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined)?.trim() ?? '';
}

export function isGoogleSyncConfigured(): boolean {
  return getGoogleClientId().length > 0;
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

    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_APPDATA_SCOPE,
      callback: (response) => {
        if (response.error || !response.access_token) {
          reject(new Error(response.error ?? 'Failed to acquire Google access token.'));
          return;
        }
        const expiresInMs = (response.expires_in ?? 3500) * 1000;
        resolve({
          accessToken: response.access_token,
          expiresAt: Date.now() + expiresInMs - 30_000,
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

interface DriveFileEntry {
  id: string;
  name: string;
  modifiedTime?: string;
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

async function findRemoteDbFile(accessToken: string): Promise<DriveFileEntry | null> {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name = '${DB_FILENAME}' and trashed = false`,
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
    if (res.status === 404) {
      throw new Error(
        'Previously linked Drive backup was not found (it may have been deleted or belongs to a different Google account). Disconnect and reconnect to re-link.',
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
): Promise<{ fileId: string; etag: string | null }> {
  const metadata = {
    name: DB_FILENAME,
    parents: ['appDataFolder'],
    mimeType: 'application/json',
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
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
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
): Promise<UpdateResult> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json; charset=UTF-8',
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
}

export interface SyncOptions {
  /**
   * When true (idle background poll with no local edits), sends If-None-Match so
   * Drive can respond 304 Not Modified without downloading or re-uploading db.json.
   */
  skipUploadIfUnchanged?: boolean;
}

/**
 * Perform a Google Drive sync using appDataFolder + ETag / If-Match concurrency control.
 * If a 412 Precondition Failed occurs during PATCH, automatically re-downloads remote db.json,
 * merges via deterministic LWW + cycle breaker + orphan guard, and retries once.
 */
export async function syncWithGoogleDrive(
  accessToken: string,
  localTasks: Task[],
  syncMeta: SyncMeta,
  options: SyncOptions = {},
): Promise<SyncOutcome> {
  let fileId = syncMeta.driveFileId;

  if (!fileId) {
    const existing = await findRemoteDbFile(accessToken);
    if (existing) {
      fileId = existing.id;
    }
  }

  // Case 1: No remote db.json yet — create it
  if (!fileId) {
    const pruned = pruneOldTombstones(localTasks);
    const snapshot: DbSnapshot = {
      version: 1,
      exportedAt: Date.now(),
      tasks: pruned,
    };
    const created = await createRemoteDbFile(accessToken, snapshot);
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
    };
  }

  // Case 2: Fetch remote db.json (with optional If-None-Match for lightweight idle polling)
  const conditionalEtag = options.skipUploadIfUnchanged ? syncMeta.driveEtag : null;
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
    };
  }

  const firstMerge = mergeTaskSets(localTasks, remote.snapshot.tasks);
  const prunedMerged = pruneOldTombstones(firstMerge.merged);

  // If this was an idle pull and our local set had no changes, skip re-uploading if remote already matches
  if (
    options.skipUploadIfUnchanged &&
    firstMerge.cyclesBroken === 0 &&
    firstMerge.orphansPromoted === 0 &&
    JSON.stringify(prunedMerged) === JSON.stringify(remote.snapshot.tasks)
  ) {
    return {
      tasks: prunedMerged,
      metaPatch: {
        driveFileId: fileId,
        driveEtag: remote.etag,
        lastSyncedAt: Date.now(),
        lastError: null,
      },
      cyclesBroken: 0,
      orphansPromoted: 0,
      conflictsResolved: firstMerge.conflictsResolved,
      direction: 'merged',
    };
  }

  const snapshot: DbSnapshot = {
    version: 1,
    exportedAt: Date.now(),
    tasks: prunedMerged,
  };

  const updateRes = await updateRemoteDbFile(accessToken, fileId, snapshot, remote.etag);

  if (updateRes.ok) {
    return {
      tasks: prunedMerged,
      metaPatch: {
        driveFileId: fileId,
        driveEtag: updateRes.etag,
        lastSyncedAt: Date.now(),
        lastError: null,
      },
      cyclesBroken: firstMerge.cyclesBroken,
      orphansPromoted: firstMerge.orphansPromoted,
      conflictsResolved: firstMerge.conflictsResolved,
      direction: remote.snapshot.tasks.length > 0 ? 'merged' : 'pushed',
    };
  }

  // Case 3: 412 Precondition Failed — refetch, re-merge, retry upload once
  const retryRemote = await downloadRemoteDbFile(accessToken, fileId);
  if (retryRemote.notModified) {
    throw new Error('Unexpected 304 response during conflict retry.');
  }
  const retryMerge = mergeTaskSets(prunedMerged, retryRemote.snapshot.tasks);
  const retryPruned = pruneOldTombstones(retryMerge.merged);

  const retrySnapshot: DbSnapshot = {
    version: 1,
    exportedAt: Date.now(),
    tasks: retryPruned,
  };

  const retryRes = await updateRemoteDbFile(accessToken, fileId, retrySnapshot, retryRemote.etag);
  if (!retryRes.ok) {
    throw new Error('Drive file changed concurrently twice. Please retry sync in a moment.');
  }

  return {
    tasks: retryPruned,
    metaPatch: {
      driveFileId: fileId,
      driveEtag: retryRes.etag,
      lastSyncedAt: Date.now(),
      lastError: null,
    },
    cyclesBroken: firstMerge.cyclesBroken + retryMerge.cyclesBroken,
    orphansPromoted: firstMerge.orphansPromoted + retryMerge.orphansPromoted,
    conflictsResolved: firstMerge.conflictsResolved + retryMerge.conflictsResolved,
    direction: 'merged',
  };
}
