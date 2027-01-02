import { describe, expect, it } from 'vitest';
import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
  sanitizeMarkdownImageUrl,
  sanitizeMarkdownLinkUrl,
  summarizeMarkdownNotes,
} from './markdown';

describe('markdown URL sanitization', () => {
  it('allows https, http, and mailto links while blocking javascript and data URIs', () => {
    expect(sanitizeMarkdownLinkUrl('https://example.com/docs')).toBe('https://example.com/docs');
    expect(sanitizeMarkdownLinkUrl('http://localhost:5173')).toBe('http://localhost:5173/');
    expect(sanitizeMarkdownLinkUrl('mailto:test@example.com')).toBe('mailto:test@example.com');
    expect(sanitizeMarkdownLinkUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeMarkdownLinkUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
  });

  it('allows https images and safe raster data URIs while blocking http and SVG data URIs', () => {
    expect(sanitizeMarkdownImageUrl('https://cdn.example.com/pic.png')).toBe(
      'https://cdn.example.com/pic.png',
    );
    expect(
      sanitizeMarkdownImageUrl('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA'),
    ).toBe('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAUA');
    expect(sanitizeMarkdownImageUrl('http://insecure.example.com/pic.png')).toBeNull();
    expect(
      sanitizeMarkdownImageUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+'),
    ).toBeNull();
    expect(sanitizeMarkdownImageUrl('javascript:alert(1)')).toBeNull();
  });
});

describe('markdown parsing & summarization', () => {
  it('parses inline formatting, links, autolinks, and images safely', () => {
    const tokens = parseInlineMarkdown(
      'See **bold**, *italic*, ~~old~~, `code`, [Docs](https://example.com), https://foo.bar/a, and [Bad](javascript:alert(1))',
    );
    expect(tokens.some((t) => t.type === 'bold' && t.text === 'bold')).toBe(true);
    expect(tokens.some((t) => t.type === 'italic' && t.text === 'italic')).toBe(true);
    expect(tokens.some((t) => t.type === 'strike' && t.text === 'old')).toBe(true);
    expect(tokens.some((t) => t.type === 'code' && t.text === 'code')).toBe(true);
    expect(
      tokens.some((t) => t.type === 'link' && t.label === 'Docs' && t.url === 'https://example.com/'),
    ).toBe(true);
    expect(tokens.some((t) => t.type === 'link' && t.url === 'https://foo.bar/a')).toBe(true);
    // Unsafe javascript: link falls back to plain text label
    expect(tokens.some((t) => t.type === 'text' && t.text === 'Bad')).toBe(true);
    expect(tokens.some((t) => t.type === 'link' && t.url.startsWith('javascript:'))).toBe(false);
  });

  it('parses headings, lists, standalone images, and paragraphs', () => {
    const md = [
      '## Checklist',
      '- First item',
      '- Second [link](https://example.com)',
      '',
      '![Mockup](https://example.com/mockup.png)',
      '',
      'Final note paragraph',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'list', 'image', 'paragraph']);

    const summary = summarizeMarkdownNotes(md);
    expect(summary.hasNotes).toBe(true);
    expect(summary.hasImages).toBe(true);
    expect(summary.hasLinks).toBe(true);
    expect(summary.firstImageUrl).toBe('https://example.com/mockup.png');
    expect(summary.plainPreview).toContain('Checklist');
  });
});
