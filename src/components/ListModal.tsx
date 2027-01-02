import { useEffect, useRef, useState } from 'react';
import { Loader2, LogOut, Mail, Plus, Trash2, Users, X } from 'lucide-react';
import { DEFAULT_LIST_ID, DEFAULT_LIST_SETTINGS } from '../lib/db';
import type { ListBehaviorSettings, TaskList } from '../types/task';

interface ListModalProps {
  isOpen: boolean;
  mode: 'create' | 'edit';
  initialList: TaskList | null;
  canDelete: boolean;
  isDriveConfigured: boolean;
  onClose: () => void;
  onCreateList: (input: {
    name: string;
    settings?: ListBehaviorSettings;
    shareWithDrive?: boolean;
    sharedWith?: string[];
  }) => Promise<void>;
  onRenameList: (listId: string, newName: string) => Promise<void>;
  onUpdateListSettings: (listId: string, settings: ListBehaviorSettings) => Promise<void>;
  onDeleteList: (listId: string) => Promise<void>;
  onShareListWithEmail: (
    listId: string,
    email: string,
    role?: 'writer' | 'reader',
  ) => Promise<void>;
  onRemoveCollaborator: (
    listId: string,
    permissionId: string,
    emailLabel?: string,
  ) => Promise<void>;
}

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getInitials(name?: string | null, email?: string): string {
  const src = (name || email || '?').trim();
  const parts = src.split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

export function ListModal({
  isOpen,
  mode,
  initialList,
  canDelete,
  isDriveConfigured,
  onClose,
  onCreateList,
  onRenameList,
  onUpdateListSettings,
  onDeleteList,
  onShareListWithEmail,
  onRemoveCollaborator,
}: ListModalProps) {
  const [name, setName] = useState('');
  const [behavior, setBehavior] = useState<ListBehaviorSettings>(() => ({
    ...DEFAULT_LIST_SETTINGS,
  }));
  const [shareEnabled, setShareEnabled] = useState(false);
  const [emailInput, setEmailInput] = useState('');
  const [inviteRole, setInviteRole] = useState<'writer' | 'reader'>('writer');
  const [emails, setEmails] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const initialListId = initialList?.id ?? null;

  useEffect(() => {
    if (!isOpen) return;
    if (mode === 'edit' && initialList) {
      setName(initialList.name);
      setBehavior({ ...DEFAULT_LIST_SETTINGS, ...initialList.settings });
      const existingEmails = initialList.sharedWith ?? [];
      setEmails(existingEmails);
      setShareEnabled(existingEmails.length > 0 || initialList.syncMode === 'shared-drive');
    } else {
      setName('');
      setBehavior({ ...DEFAULT_LIST_SETTINGS });
      setEmails([]);
      setShareEnabled(false);
    }
    setEmailInput('');
    setInviteRole('writer');
    setErrorMsg(null);
    setBusy(false);
    setConfirmDelete(false);
    window.setTimeout(() => nameInputRef.current?.focus(), 20);
    // Intentionally depend on initialListId (not the initialList object reference) so
    // background Drive sync updates never wipe typed inputs or steal focus from the email field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, mode, initialListId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, isOpen, onClose]);

  if (!isOpen) return null;

  const isOwner = mode === 'create' || initialList?.role === 'owner';
  const isPersonalList = mode === 'edit' && initialList?.id === DEFAULT_LIST_ID;
  const liveCollaborators = initialList?.collaborators ?? [];

  const handleAddEmail = async () => {
    const cleaned = emailInput.trim().toLowerCase();
    if (!cleaned) return;
    if (!SIMPLE_EMAIL_RE.test(cleaned)) {
      setErrorMsg('Please enter a valid Google email address.');
      return;
    }

    if (mode === 'create') {
      if (emails.includes(cleaned)) {
        setErrorMsg('That email is already in the list.');
        return;
      }
      setEmails((prev) => [...prev, cleaned]);
      setEmailInput('');
      setErrorMsg(null);
      return;
    }

    // Live invite in Edit mode
    if (initialList) {
      setBusy(true);
      setErrorMsg(null);
      try {
        await onShareListWithEmail(initialList.id, cleaned, inviteRole);
        setEmailInput('');
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not share with this email.');
      } finally {
        setBusy(false);
      }
    }
  };

  const handleRemovePendingEmail = (email: string) => {
    setEmails((prev) => prev.filter((e) => e !== email));
  };

  const handleRemoveLiveCollaborator = async (permissionId: string, email: string) => {
    if (!initialList) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await onRemoveCollaborator(initialList.id, permissionId, email);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not remove collaborator.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;

    setBusy(true);
    setErrorMsg(null);
    try {
      if (mode === 'create') {
        // Include any typed email that wasn't clicked with "+" yet
        const pendingEmail = emailInput.trim().toLowerCase();
        const finalEmails =
          shareEnabled && SIMPLE_EMAIL_RE.test(pendingEmail) && !emails.includes(pendingEmail)
            ? [...emails, pendingEmail]
            : emails;
        await onCreateList({
          name: trimmed,
          settings: behavior,
          shareWithDrive: shareEnabled,
          sharedWith: shareEnabled ? finalEmails : undefined,
        });
      } else if (initialList && isOwner) {
        if (trimmed !== initialList.name) {
          await onRenameList(initialList.id, trimmed);
        }
        const prevBehavior = { ...DEFAULT_LIST_SETTINGS, ...initialList.settings };
        if (
          behavior.autoArchiveCompletedRoots !== prevBehavior.autoArchiveCompletedRoots ||
          behavior.autoArchiveCompletedSubtasks !== prevBehavior.autoArchiveCompletedSubtasks ||
          behavior.reuseArchivedTasks !== prevBehavior.reuseArchivedTasks
        ) {
          await onUpdateListSettings(initialList.id, behavior);
        }
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!initialList || busy) return;
    setBusy(true);
    try {
      await onDeleteList(initialList.id);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/50 px-3 pt-3 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="list-modal-title"
        className="custom-scrollbar max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h2
            id="list-modal-title"
            className="text-sm font-semibold text-slate-900 dark:text-slate-100"
          >
            {mode === 'create'
              ? 'New Task List'
              : isOwner
                ? 'Manage List'
                : 'Shared List Details'}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4 p-5">
          <div>
            <label
              htmlFor="list-name-input"
              className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              List Name <span className="text-rose-500">*</span>
            </label>
            <input
              ref={nameInputRef}
              id="list-name-input"
              type="text"
              required
              disabled={!isOwner || busy}
              maxLength={60}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Work, Home Renovation, Groceries"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:ring-indigo-900/40"
            />
          </div>

          {/* Per-list Task Behavior Settings */}
          <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Task Behavior
              </span>
              {!isOwner && (
                <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500">
                  Managed by list owner
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Auto-archive completed root tasks
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Move completed root tasks out of the active view automatically.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!isOwner || busy}
                aria-checked={behavior.autoArchiveCompletedRoots}
                onClick={() =>
                  setBehavior((prev) => ({
                    ...prev,
                    autoArchiveCompletedRoots: !prev.autoArchiveCompletedRoots,
                  }))
                }
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors disabled:opacity-50 ${
                  isOwner && !busy ? 'cursor-pointer' : 'cursor-default'
                } ${
                  behavior.autoArchiveCompletedRoots
                    ? 'bg-indigo-600'
                    : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    behavior.autoArchiveCompletedRoots ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5 dark:border-slate-800">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Auto-archive completed subtasks
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Archive completed subtasks while remembering their parent task.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!isOwner || busy}
                aria-checked={behavior.autoArchiveCompletedSubtasks}
                onClick={() =>
                  setBehavior((prev) => ({
                    ...prev,
                    autoArchiveCompletedSubtasks: !prev.autoArchiveCompletedSubtasks,
                  }))
                }
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors disabled:opacity-50 ${
                  isOwner && !busy ? 'cursor-pointer' : 'cursor-default'
                } ${
                  behavior.autoArchiveCompletedSubtasks
                    ? 'bg-indigo-600'
                    : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    behavior.autoArchiveCompletedSubtasks ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-2.5 dark:border-slate-800">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Reuse archived tasks
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Suggest matching archived tasks as you type to reopen them in place.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                disabled={!isOwner || busy}
                aria-checked={behavior.reuseArchivedTasks}
                onClick={() =>
                  setBehavior((prev) => ({
                    ...prev,
                    reuseArchivedTasks: !prev.reuseArchivedTasks,
                  }))
                }
                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors disabled:opacity-50 ${
                  isOwner && !busy ? 'cursor-pointer' : 'cursor-default'
                } ${
                  behavior.reuseArchivedTasks
                    ? 'bg-indigo-600'
                    : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                    behavior.reuseArchivedTasks ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Share with other Google Drive users */}
          {isDriveConfigured && isPersonalList && (
            <div className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              <Users className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
              <div className="leading-relaxed">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  Private Personal List
                </div>
                <p className="mt-0.5 text-[11px]">
                  Your Personal list is private and cannot be shared. To collaborate with other
                  Google Drive users, create a new list and enable sharing.
                </p>
              </div>
            </div>
          )}

          {isDriveConfigured && !isPersonalList && (
            <div className="space-y-3 rounded-xl border border-slate-200 p-3.5 dark:border-slate-800">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Users className="h-4 w-4 shrink-0 text-indigo-500 dark:text-indigo-400" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {isOwner
                        ? 'Share with other Google Drive users'
                        : `Shared list (${initialList?.role === 'reader' ? 'View only' : 'Editor'})`}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {isOwner
                        ? 'Stores this list in Google Drive so collaborators can sync it'
                        : 'Managed by the list owner in Google Drive'}
                    </div>
                  </div>
                </div>
                {isOwner && mode === 'create' && (
                  <button
                    type="button"
                    role="switch"
                    disabled={busy}
                    aria-checked={shareEnabled}
                    onClick={() => setShareEnabled((prev) => !prev)}
                    className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                      shareEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                        shareEnabled ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                )}
              </div>

              {(shareEnabled || mode === 'edit') && (
                <div className="space-y-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                  {isOwner && (
                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <Mail className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="email"
                          disabled={busy}
                          value={emailInput}
                          onChange={(e) => {
                            setEmailInput(e.target.value);
                            if (errorMsg) setErrorMsg(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleAddEmail();
                            }
                          }}
                          placeholder="collaborator@gmail.com"
                          className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-2.5 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:placeholder:text-slate-500"
                        />
                      </div>
                      {mode === 'edit' && (
                        <select
                          aria-label="Collaborator permission role"
                          disabled={busy}
                          value={inviteRole}
                          onChange={(e) => setInviteRole(e.target.value as 'writer' | 'reader')}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                        >
                          <option value="writer">Editor</option>
                          <option value="reader">Viewer</option>
                        </select>
                      )}
                      <button
                        type="button"
                        disabled={busy || !emailInput.trim()}
                        onClick={() => void handleAddEmail()}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                      >
                        {busy && mode === 'edit' ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        {mode === 'edit' ? 'Invite' : 'Add'}
                      </button>
                    </div>
                  )}

                  {/* Pending emails in Create mode */}
                  {mode === 'create' && emails.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {emails.map((email) => (
                        <span
                          key={email}
                          className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200"
                        >
                          <span>{email}</span>
                          <button
                            type="button"
                            onClick={() => handleRemovePendingEmail(email)}
                            aria-label={`Remove ${email}`}
                            className="rounded-full p-0.5 hover:bg-indigo-200/70 dark:hover:bg-indigo-900 cursor-pointer"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Live collaborators in Edit mode */}
                  {mode === 'edit' && liveCollaborators.length > 0 && (
                    <div className="space-y-1.5">
                      {liveCollaborators.map((c) => (
                        <div
                          key={c.email}
                          className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs dark:bg-slate-950/60"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {c.picture ? (
                              <img
                                src={c.picture}
                                alt={c.name ?? c.email}
                                referrerPolicy="no-referrer"
                                className="h-6 w-6 shrink-0 rounded-full object-cover"
                              />
                            ) : (
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-bold text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                                {getInitials(c.name, c.email)}
                              </span>
                            )}
                            <div className="min-w-0 leading-tight">
                              {c.name && (
                                <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                                  {c.name}
                                </div>
                              )}
                              <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                                {c.email}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium capitalize text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                              {c.role === 'writer' ? 'Editor' : c.role === 'reader' ? 'Viewer' : 'Owner'}
                            </span>
                            {isOwner && c.role !== 'owner' && c.permissionId && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  void handleRemoveLiveCollaborator(c.permissionId!, c.email)
                                }
                                title={`Remove ${c.email}`}
                                aria-label={`Remove ${c.email}`}
                                className="rounded p-1 text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400 cursor-pointer"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {isOwner && (
                    <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      Invited users receive a Google Drive notification and can open this list in
                      Taskigrafo via <strong>Lists → Join shared list…</strong>
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
              {errorMsg}
            </p>
          )}

          {/* Footer actions */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
            {mode === 'edit' && initialList && canDelete && !isPersonalList ? (
              !confirmDelete ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-40 dark:text-rose-400 dark:hover:bg-rose-950/50 cursor-pointer"
                >
                  {isOwner ? <Trash2 className="h-3.5 w-3.5" /> : <LogOut className="h-3.5 w-3.5" />}
                  {isOwner ? 'Delete list' : 'Leave list'}
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-medium text-rose-700 dark:text-rose-400">
                    {isOwner && initialList.driveFileId
                      ? 'Delete local + Drive?'
                      : isOwner
                        ? 'Delete list & tasks?'
                        : 'Leave list?'}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleConfirmDelete()}
                    className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-40 cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 cursor-pointer"
              >
                {isOwner ? 'Cancel' : 'Close'}
              </button>
              {isOwner && (
                <button
                  type="submit"
                  disabled={busy || !name.trim()}
                  className="btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium disabled:opacity-40"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {mode === 'create'
                    ? shareEnabled
                      ? 'Create & Share'
                      : 'Create List'
                    : 'Save'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
