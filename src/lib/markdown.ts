export type MarkdownInlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'strike'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; url: string }
  | { type: 'image'; alt: string; url: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3; tokens: MarkdownInlineToken[] }
  | { type: 'list'; ordered: boolean; items: MarkdownInlineToken[][] }
  | { type: 'image'; alt: string; url: string }
  | { type: 'paragraph'; tokens: MarkdownInlineToken[] };

export interface MarkdownSummary {
  hasNotes: boolean;
  hasImages: boolean;
  hasLinks: boolean;
  firstImageUrl: string | null;
  lineCount: number;
  plainPreview: string;
}

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;

/**
 * Allow only http:, https:, and mailto: URLs for rendered Markdown links.
 */
export function sanitizeMarkdownLinkUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Allow only https: URLs or safe raster data:image/*;base64 URIs (explicitly blocks SVG/scripts).
 */
export function sanitizeMarkdownImageUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

const INLINE_PATTERN =
  /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|~~([^~\n]+)~~|\*([^*\n]+)\*|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function parseInlineMarkdown(input: string): MarkdownInlineToken[] {
  const tokens: MarkdownInlineToken[] = [];
  let lastIndex = 0;

  INLINE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_PATTERN.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'text', text: input.slice(lastIndex, match.index) });
    }

    if (match[2] !== undefined) {
      // ![alt](url)
      const alt = match[1] ?? '';
      const safeImg = sanitizeMarkdownImageUrl(match[2]);
      if (safeImg) {
        tokens.push({ type: 'image', alt, url: safeImg });
      } else {
        const safeLink = sanitizeMarkdownLinkUrl(match[2]);
        if (safeLink) {
          tokens.push({ type: 'link', label: alt || safeLink, url: safeLink });
        } else {
          tokens.push({ type: 'text', text: match[0] });
        }
      }
    } else if (match[4] !== undefined) {
      // [label](url)
      const label = match[3];
      const safeUrl = sanitizeMarkdownLinkUrl(match[4]);
      if (safeUrl) {
        tokens.push({ type: 'link', label, url: safeUrl });
      } else {
        tokens.push({ type: 'text', text: label });
      }
    } else if (match[5] !== undefined) {
      tokens.push({ type: 'code', text: match[5] });
    } else if (match[6] !== undefined) {
      tokens.push({ type: 'bold', text: match[6] });
    } else if (match[7] !== undefined) {
      tokens.push({ type: 'strike', text: match[7] });
    } else if (match[8] !== undefined) {
      tokens.push({ type: 'italic', text: match[8] });
    } else if (match[9] !== undefined) {
      const safeUrl = sanitizeMarkdownLinkUrl(match[9]);
      if (safeUrl) {
        tokens.push({ type: 'link', label: match[9], url: safeUrl });
      } else {
        tokens.push({ type: 'text', text: match[9] });
      }
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'text', text: input.slice(lastIndex) });
  }

  return tokens;
}

const STANDALONE_IMAGE_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;
const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const UNORDERED_LIST_RE = /^[-*•]\s+(.+)$/;
const ORDERED_LIST_RE = /^\d+\.\s+(.+)$/;

export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Standalone image line
    const imgMatch = STANDALONE_IMAGE_RE.exec(trimmed);
    if (imgMatch) {
      const safeUrl = sanitizeMarkdownImageUrl(imgMatch[2]);
      if (safeUrl) {
        blocks.push({ type: 'image', alt: imgMatch[1] ?? '', url: safeUrl });
        i += 1;
        continue;
      }
    }

    // Heading
    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({
        type: 'heading',
        level,
        tokens: parseInlineMarkdown(headingMatch[2]),
      });
      i += 1;
      continue;
    }

    // Unordered list
    if (UNORDERED_LIST_RE.test(trimmed)) {
      const items: MarkdownInlineToken[][] = [];
      while (i < lines.length) {
        const m = UNORDERED_LIST_RE.exec(lines[i].trim());
        if (!m) break;
        items.push(parseInlineMarkdown(m[1]));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (ORDERED_LIST_RE.test(trimmed)) {
      const items: MarkdownInlineToken[][] = [];
      while (i < lines.length) {
        const m = ORDERED_LIST_RE.exec(lines[i].trim());
        if (!m) break;
        items.push(parseInlineMarkdown(m[1]));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (join consecutive non-special lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (
        !t ||
        STANDALONE_IMAGE_RE.test(t) ||
        HEADING_RE.test(t) ||
        UNORDERED_LIST_RE.test(t) ||
        ORDERED_LIST_RE.test(t)
      ) {
        break;
      }
      paraLines.push(t);
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({
        type: 'paragraph',
        tokens: parseInlineMarkdown(paraLines.join(' ')),
      });
    }
  }

  return blocks;
}

function tokensToPlainText(tokens: MarkdownInlineToken[]): string {
  return tokens
    .map((t) => {
      if (t.type === 'link') return t.label;
      if (t.type === 'image') return t.alt || 'Image';
      return t.text;
    })
    .join('');
}

export function summarizeMarkdownNotes(notes: string | undefined): MarkdownSummary {
  if (!notes || !notes.trim()) {
    return {
      hasNotes: false,
      hasImages: false,
      hasLinks: false,
      firstImageUrl: null,
      lineCount: 0,
      plainPreview: '',
    };
  }

  const blocks = parseMarkdownBlocks(notes);
  let hasImages = false;
  let hasLinks = false;
  let firstImageUrl: string | null = null;
  let lineCount = 0;
  const plainParts: string[] = [];

  const scanTokens = (tokens: MarkdownInlineToken[]) => {
    for (const t of tokens) {
      if (t.type === 'image') {
        hasImages = true;
        if (!firstImageUrl) firstImageUrl = t.url;
      } else if (t.type === 'link') {
        hasLinks = true;
      }
    }
  };

  for (const block of blocks) {
    if (block.type === 'image') {
      hasImages = true;
      if (!firstImageUrl) firstImageUrl = block.url;
      if (block.alt) plainParts.push(block.alt);
    } else if (block.type === 'heading' || block.type === 'paragraph') {
      scanTokens(block.tokens);
      const txt = tokensToPlainText(block.tokens).trim();
      if (txt) {
        plainParts.push(txt);
        lineCount += Math.max(1, Math.ceil(txt.length / 34));
      }
    } else if (block.type === 'list') {
      for (const item of block.items) {
        scanTokens(item);
        const txt = tokensToPlainText(item).trim();
        if (txt) {
          plainParts.push(txt);
          lineCount += Math.max(1, Math.ceil(txt.length / 32));
        }
      }
    }
  }

  const plainPreview = plainParts.join(' · ').slice(0, 120);
  return {
    hasNotes: true,
    hasImages,
    hasLinks,
    firstImageUrl,
    lineCount: Math.max(lineCount, hasImages ? 1 : 0),
    plainPreview: plainPreview || (hasImages ? 'Image' : ''),
  };
}
