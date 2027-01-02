import type { DbSnapshot, ListBehaviorSettings, Priority, Task } from '../types/task';
import { mergeTaskSets } from './tree';

export const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_TASK_COUNT = 25_000;
export const MAX_ID_LENGTH = 128;
export const MAX_TITLE_LENGTH = 300;
export const MAX_NOTES_LENGTH = 10_000;

const VALID_PRIORITIES = new Set<Priority>(['high', 'medium', 'low', 'none']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export interface ValidatedSnapshotResult {
  snapshot: DbSnapshot;
  cyclesBroken: number;
  orphansPromoted: number;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidDueDate(value: unknown): value is string | null {
  if (value === null || value === undefined || value === '') return true;
  if (typeof value !== 'string') return false;
  if (ISO_DATE_RE.test(value)) return true;
  return !Number.isNaN(Date.parse(value));
}

function sanitizeTask(raw: unknown, index: number): Task {
  if (!isPlainRecord(raw)) {
    throw new Error(`Invalid task at index ${index}: expected an object.`);
  }

  for (const key of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(raw, key)) {
      throw new Error(`Invalid task at index ${index}: forbidden property "${key}".`);
    }
  }

  if (typeof raw.id !== 'string' || raw.id.trim().length === 0 || raw.id.length > MAX_ID_LENGTH) {
    throw new Error(`Invalid task at index ${index}: "id" must be a non-empty string (max ${MAX_ID_LENGTH} chars).`);
  }

  let listId: string | undefined;
  if (raw.listId !== undefined && raw.listId !== null) {
    if (typeof raw.listId !== 'string' || raw.listId.trim().length === 0 || raw.listId.length > MAX_ID_LENGTH) {
      throw new Error(`Invalid task "${raw.id}": "listId" must be a non-empty string if provided.`);
    }
    listId = raw.listId.trim();
  }

  let parentId: string | null = null;
  if (raw.parentId !== undefined && raw.parentId !== null) {
    if (typeof raw.parentId !== 'string' || raw.parentId.length === 0 || raw.parentId.length > MAX_ID_LENGTH) {
      throw new Error(`Invalid task "${raw.id}": "parentId" must be a string or null.`);
    }
    parentId = raw.parentId;
  }

  if (typeof raw.title !== 'string') {
    throw new Error(`Invalid task "${raw.id}": "title" must be a string.`);
  }
  const title = raw.title.trim().slice(0, MAX_TITLE_LENGTH);

  let notes: string | undefined;
  if (raw.notes !== undefined && raw.notes !== null) {
    if (typeof raw.notes !== 'string') {
      throw new Error(`Invalid task "${raw.id}": "notes" must be a string if provided.`);
    }
    const trimmedNotes = raw.notes.trim().slice(0, MAX_NOTES_LENGTH);
    notes = trimmedNotes.length > 0 ? trimmedNotes : undefined;
  }

  if (typeof raw.completed !== 'boolean') {
    throw new Error(`Invalid task "${raw.id}": "completed" must be a boolean.`);
  }

  if (typeof raw.priority !== 'string' || !VALID_PRIORITIES.has(raw.priority as Priority)) {
    throw new Error(
      `Invalid task "${raw.id}": "priority" must be one of high, medium, low, or none.`,
    );
  }
  const priority = raw.priority as Priority;

  if (!isValidDueDate(raw.dueDate)) {
    throw new Error(`Invalid task "${raw.id}": "dueDate" must be null or a valid ISO date.`);
  }
  const dueDate = typeof raw.dueDate === 'string' && raw.dueDate.length > 0 ? raw.dueDate : null;

  let assigneeEmail: string | null = null;
  if (raw.assigneeEmail !== undefined && raw.assigneeEmail !== null) {
    if (typeof raw.assigneeEmail !== 'string' || raw.assigneeEmail.length > 254) {
      throw new Error(`Invalid task "${raw.id}": "assigneeEmail" must be a string or null.`);
    }
    const trimmedEmail = raw.assigneeEmail.trim().toLowerCase();
    assigneeEmail = trimmedEmail.length > 0 ? trimmedEmail : null;
  }

  let sortOrder: number | undefined;
  if (raw.sortOrder !== undefined && raw.sortOrder !== null) {
    if (typeof raw.sortOrder !== 'number' || !Number.isFinite(raw.sortOrder)) {
      throw new Error(`Invalid task "${raw.id}": "sortOrder" must be a finite number if provided.`);
    }
    sortOrder = raw.sortOrder;
  }

  if (typeof raw.createdAt !== 'number' || !Number.isFinite(raw.createdAt)) {
    throw new Error(`Invalid task "${raw.id}": "createdAt" must be a finite number.`);
  }

  if (typeof raw.updatedAt !== 'number' || !Number.isFinite(raw.updatedAt)) {
    throw new Error(`Invalid task "${raw.id}": "updatedAt" must be a finite number.`);
  }

  let completedAt: number | null;
  if (raw.completedAt === null || raw.completedAt === undefined) {
    completedAt = null;
  } else if (typeof raw.completedAt === 'number' && Number.isFinite(raw.completedAt)) {
    completedAt = raw.completedAt;
  } else {
    throw new Error(`Invalid task "${raw.id}": "completedAt" must be null or a finite number.`);
  }

  let archivedAt: number | null;
  if (raw.archivedAt === null || raw.archivedAt === undefined) {
    archivedAt = null;
  } else if (typeof raw.archivedAt === 'number' && Number.isFinite(raw.archivedAt)) {
    archivedAt = raw.archivedAt;
  } else {
    throw new Error(`Invalid task "${raw.id}": "archivedAt" must be null or a finite number.`);
  }

  let openCount: number | undefined;
  if (raw.openCount !== undefined && raw.openCount !== null) {
    if (
      typeof raw.openCount !== 'number' ||
      !Number.isInteger(raw.openCount) ||
      raw.openCount < 0
    ) {
      throw new Error(
        `Invalid task "${raw.id}": "openCount" must be a non-negative integer if provided.`,
      );
    }
    openCount = raw.openCount;
  }

  let closedCount: number | undefined;
  if (raw.closedCount !== undefined && raw.closedCount !== null) {
    if (
      typeof raw.closedCount !== 'number' ||
      !Number.isInteger(raw.closedCount) ||
      raw.closedCount < 0
    ) {
      throw new Error(
        `Invalid task "${raw.id}": "closedCount" must be a non-negative integer if provided.`,
      );
    }
    closedCount = raw.closedCount;
  }

  let lastClosedAt: number | null | undefined;
  if (raw.lastClosedAt === null) {
    lastClosedAt = null;
  } else if (raw.lastClosedAt !== undefined) {
    if (typeof raw.lastClosedAt !== 'number' || !Number.isFinite(raw.lastClosedAt)) {
      throw new Error(`Invalid task "${raw.id}": "lastClosedAt" must be null or a finite number.`);
    }
    lastClosedAt = raw.lastClosedAt;
  }

  let deletedAt: number | null;
  if (raw.deletedAt === null || raw.deletedAt === undefined) {
    deletedAt = null;
  } else if (typeof raw.deletedAt === 'number' && Number.isFinite(raw.deletedAt)) {
    deletedAt = raw.deletedAt;
  } else {
    throw new Error(`Invalid task "${raw.id}": "deletedAt" must be null or a finite number.`);
  }

  return {
    id: raw.id,
    ...(listId ? { listId } : {}),
    parentId,
    title,
    notes,
    completed: raw.completed,
    priority,
    dueDate,
    ...(assigneeEmail !== null ? { assigneeEmail } : {}),
    ...(sortOrder !== undefined ? { sortOrder } : {}),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    completedAt,
    archivedAt,
    ...(openCount !== undefined ? { openCount } : {}),
    ...(closedCount !== undefined ? { closedCount } : {}),
    ...(lastClosedAt !== undefined ? { lastClosedAt } : {}),
    deletedAt,
  };
}

/**
 * Strictly validate and sanitize a parsed snapshot object.
 * Strips unknown keys, deduplicates by id (keeping latest updatedAt),
 * and repairs orphaned parentId links and cycles.
 */
export function validateSnapshotObject(raw: unknown): ValidatedSnapshotResult {
  if (!isPlainRecord(raw) || !Array.isArray(raw.tasks)) {
    throw new Error('Invalid backup file: expected a JSON snapshot with a tasks array.');
  }

  if (raw.tasks.length > MAX_TASK_COUNT) {
    throw new Error(`Backup exceeds maximum supported task count (${MAX_TASK_COUNT}).`);
  }

  const byId = new Map<string, Task>();
  for (let i = 0; i < raw.tasks.length; i += 1) {
    const clean = sanitizeTask(raw.tasks[i], i);
    const existing = byId.get(clean.id);
    if (!existing || clean.updatedAt >= existing.updatedAt) {
      byId.set(clean.id, clean);
    }
  }

  const deduped = Array.from(byId.values());
  const repaired = mergeTaskSets(deduped, []);

  const listId =
    typeof raw.listId === 'string' && raw.listId.trim().length > 0 && raw.listId.length <= MAX_ID_LENGTH
      ? raw.listId.trim()
      : undefined;
  const listName =
    typeof raw.listName === 'string' && raw.listName.trim().length > 0
      ? raw.listName.trim().slice(0, 100)
      : undefined;

  let listSettings: ListBehaviorSettings | undefined;
  if (raw.listSettings !== undefined && raw.listSettings !== null) {
    if (!isPlainRecord(raw.listSettings)) {
      throw new Error('Invalid backup file: "listSettings" must be an object if provided.');
    }
    const s = raw.listSettings;
    if (
      (s.autoArchiveCompletedRoots !== undefined &&
        typeof s.autoArchiveCompletedRoots !== 'boolean') ||
      (s.autoArchiveCompletedSubtasks !== undefined &&
        typeof s.autoArchiveCompletedSubtasks !== 'boolean') ||
      (s.reuseArchivedTasks !== undefined && typeof s.reuseArchivedTasks !== 'boolean')
    ) {
      throw new Error('Invalid backup file: "listSettings" fields must be booleans.');
    }
    listSettings = {
      autoArchiveCompletedRoots:
        typeof s.autoArchiveCompletedRoots === 'boolean' ? s.autoArchiveCompletedRoots : true,
      autoArchiveCompletedSubtasks:
        typeof s.autoArchiveCompletedSubtasks === 'boolean'
          ? s.autoArchiveCompletedSubtasks
          : false,
      reuseArchivedTasks:
        typeof s.reuseArchivedTasks === 'boolean' ? s.reuseArchivedTasks : false,
    };
  }

  return {
    snapshot: {
      version: 1,
      ...(listId ? { listId } : {}),
      ...(listName ? { listName } : {}),
      ...(listSettings ? { listSettings } : {}),
      exportedAt:
        typeof raw.exportedAt === 'number' && Number.isFinite(raw.exportedAt)
          ? raw.exportedAt
          : Date.now(),
      tasks: repaired.merged,
    },
    cyclesBroken: repaired.cyclesBroken,
    orphansPromoted: repaired.orphansPromoted,
  };
}

/**
 * Validate raw JSON string size and syntax before delegating to validateSnapshotObject.
 */
export function parseAndValidateSnapshotJson(rawJson: string): ValidatedSnapshotResult {
  if (rawJson.length > MAX_SNAPSHOT_BYTES) {
    throw new Error(
      `Backup file is too large (max ${Math.round(MAX_SNAPSHOT_BYTES / (1024 * 1024))} MB).`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid backup file: could not parse JSON.');
  }

  return validateSnapshotObject(parsed);
}
