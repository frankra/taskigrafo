import { useMemo, useState } from 'react';
import { ExternalLink, ImageOff } from 'lucide-react';
import {
  parseMarkdownBlocks,
  type MarkdownInlineToken,
} from '../lib/markdown';

interface MarkdownNotesProps {
  notes: string;
  variant?: 'compact' | 'full';
}

function MarkdownImage({
  url,
  alt,
  compact,
}: {
  url: string;
  alt: string;
  compact: boolean;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="inline-flex max-w-full items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-500 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-indigo-300"
      >
        <ImageOff className="h-3 w-3 shrink-0" />
        <span className="truncate">{alt || 'Image'}</span>
      </a>
    );
  }

  return (
    <img
      src={url}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={
        compact
          ? 'max-h-20 w-full rounded-lg border border-slate-200/80 object-cover dark:border-slate-700/80'
          : 'max-h-[60vh] w-full rounded-xl border border-slate-200 bg-slate-50 object-contain dark:border-slate-700 dark:bg-slate-950'
      }
    />
  );
}

function renderInlineTokens(tokens: MarkdownInlineToken[], compact: boolean) {
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'text':
        return <span key={idx}>{token.text}</span>;
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-slate-800 dark:text-slate-200">
            {token.text}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic">
            {token.text}
          </em>
        );
      case 'strike':
        return (
          <del key={idx} className="line-through opacity-75">
            {token.text}
          </del>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {token.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={idx}
            href={token.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            className="inline-flex max-w-full items-baseline gap-0.5 break-all text-indigo-600 underline decoration-indigo-300 underline-offset-2 hover:text-indigo-700 dark:text-indigo-400 dark:decoration-indigo-600 dark:hover:text-indigo-300"
          >
            <span>{token.label}</span>
            {!compact && <ExternalLink className="inline h-2.5 w-2.5 shrink-0 self-center" />}
          </a>
        );
      case 'image':
        return (
          <span key={idx} className="my-1 block">
            <MarkdownImage url={token.url} alt={token.alt} compact={compact} />
          </span>
        );
    }
  });
}

export function MarkdownNotes({ notes, variant = 'compact' }: MarkdownNotesProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(notes), [notes]);
  const compact = variant === 'compact';

  if (blocks.length === 0) return null;

  return (
    <div
      className={
        compact
          ? 'space-y-1 text-[11px] leading-snug text-slate-600 dark:text-slate-300'
          : 'space-y-2.5 text-sm leading-relaxed text-slate-700 dark:text-slate-200'
      }
    >
      {blocks.map((block, idx) => {
        if (block.type === 'image') {
          return <MarkdownImage key={idx} url={block.url} alt={block.alt} compact={compact} />;
        }
        if (block.type === 'heading') {
          const sizeClass = compact
            ? 'text-[11px] font-semibold text-slate-800 dark:text-slate-100'
            : block.level === 1
              ? 'text-base font-bold text-slate-900 dark:text-slate-100'
              : block.level === 2
                ? 'text-sm font-semibold text-slate-900 dark:text-slate-100'
                : 'text-xs font-semibold text-slate-800 dark:text-slate-200';
          return (
            <div key={idx} className={sizeClass}>
              {renderInlineTokens(block.tokens, compact)}
            </div>
          );
        }
        if (block.type === 'list') {
          const ListTag = block.ordered ? 'ol' : 'ul';
          return (
            <ListTag
              key={idx}
              className={`${block.ordered ? 'list-decimal' : 'list-disc'} space-y-0.5 pl-4`}
            >
              {block.items.map((itemTokens, itemIdx) => (
                <li key={itemIdx} className="break-words">
                  {renderInlineTokens(itemTokens, compact)}
                </li>
              ))}
            </ListTag>
          );
        }
        return (
          <p key={idx} className="break-words">
            {renderInlineTokens(block.tokens, compact)}
          </p>
        );
      })}
    </div>
  );
}
