import { useEffect, useRef } from 'react';
import { Edit3, X } from 'lucide-react';
import { MarkdownNotes } from './MarkdownNotes';

interface NotesPreviewModalProps {
  isOpen: boolean;
  title: string;
  notes: string;
  onClose: () => void;
  onEdit?: () => void;
}

export function NotesPreviewModal({
  isOpen,
  title,
  notes,
  onClose,
  onEdit,
}: NotesPreviewModalProps) {
  const scrollBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    window.setTimeout(() => scrollBodyRef.current?.focus(), 10);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/50 backdrop-blur-[1px] sm:items-center sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="notes-preview-title"
        className="flex h-[88dvh] max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:h-[85dvh] sm:max-w-4xl sm:rounded-2xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5 dark:border-slate-800">
          <h3
            id="notes-preview-title"
            className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
          >
            {title}
          </h3>
          <div className="flex shrink-0 items-center gap-1">
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Edit3 className="h-3 w-3" />
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notes preview"
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div
          ref={scrollBodyRef}
          tabIndex={-1}
          className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-5 outline-none sm:p-6"
        >
          <MarkdownNotes notes={notes} variant="full" />
        </div>
      </div>
    </div>
  );
}
