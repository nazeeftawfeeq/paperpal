/**
 * `@mozilla/readability` wrapper with GFM Markdown conversion and safe pruned-DOM fallback.
 *
 * Never mutates the live `Document` — clones before running Readability or DOM pruning.
 * Pure TypeScript — zero Chrome APIs.
 */
import { Readability } from '@mozilla/readability';
import { elementToMarkdown, htmlToMarkdown, MAX_MARKDOWN_CHARS } from './domToMarkdown';

export const MAX_EXTRACTED_TEXT_CHARS = 50_000;
export const MAX_EXCERPT_CHARS = 600;

export interface ReadableContentResult {
  title?: string;
  byline?: string;
  siteName?: string;
  excerpt: string;
  content: string;
  contentMarkdown: string;
  readingTimeMinutes: number;
  usedReadability: boolean;
}

const NOISE_SELECTORS = [
  'script',
  'style',
  'noscript',
  'nav',
  'header',
  'footer',
  'aside',
  'iframe',
  'form',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[role="complementary"]',
  '[aria-hidden="true"]',
  '.advertisement',
  '.ad',
  '.ads',
  '.sidebar',
  '.menu',
  '.cookie-banner',
  '.cookie-notice',
  '#comments',
  '.comments',
].join(', ');

export function estimateReadingTimeMinutes(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (words === 0) return 0;
  return Math.max(1, Math.round(words / 220));
}

function normalizePlainText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_EXTRACTED_TEXT_CHARS);
}

function buildExcerpt(explicitExcerpt: string | null | undefined, plainText: string): string {
  const base = (explicitExcerpt || '').replace(/\s+/g, ' ').trim();
  if (base) return base.slice(0, MAX_EXCERPT_CHARS);
  if (!plainText) return '';
  const firstPara = plainText.split('\n')[0] || plainText;
  return firstPara.slice(0, MAX_EXCERPT_CHARS);
}

function extractPrunedFallback(doc: Document, baseUrl: string): ReadableContentResult {
  const sourceRoot =
    doc.querySelector('article') ??
    doc.querySelector('main, [role="main"]') ??
    doc.body;

  if (!sourceRoot) {
    return {
      excerpt: '',
      content: '',
      contentMarkdown: '',
      readingTimeMinutes: 0,
      usedReadability: false,
    };
  }

  const clone = sourceRoot.cloneNode(true) as Element;
  clone.querySelectorAll(NOISE_SELECTORS).forEach((node) => node.remove());

  const contentMarkdown = elementToMarkdown(clone, baseUrl).slice(0, MAX_MARKDOWN_CHARS);
  const rawText = (clone as HTMLElement).innerText || clone.textContent || '';
  const content = normalizePlainText(rawText);

  return {
    excerpt: buildExcerpt(undefined, content),
    content,
    contentMarkdown,
    readingTimeMinutes: estimateReadingTimeMinutes(content),
    usedReadability: false,
  };
}

const PRE_READABILITY_NOISE = [
  'nav',
  'body > footer',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '.cookie-banner',
  '.cookie-notice',
].join(', ');

/**
 * Extract readable text, GFM Markdown, excerpt, and reading time from `doc` without
 * modifying the live DOM.
 */
export function extractReadableContent(doc: Document, baseUrl: string): ReadableContentResult {
  try {
    const docClone = doc.cloneNode(true) as Document;
    docClone.querySelectorAll(PRE_READABILITY_NOISE).forEach((node) => node.remove());
    const parsed = new Readability(docClone).parse();
    if (parsed) {
      const content = normalizePlainText(parsed.textContent || '');
      const contentMarkdown = parsed.content
        ? htmlToMarkdown(parsed.content, baseUrl).slice(0, MAX_MARKDOWN_CHARS)
        : '';

      if (content.length > 0 || contentMarkdown.length > 0) {
        return {
          title: parsed.title?.trim() || undefined,
          byline: parsed.byline?.trim() || undefined,
          siteName: parsed.siteName?.trim() || undefined,
          excerpt: buildExcerpt(parsed.excerpt, content),
          content,
          contentMarkdown,
          readingTimeMinutes: estimateReadingTimeMinutes(content || contentMarkdown),
          usedReadability: true,
        };
      }
    }
  } catch {
    // Fall back to pruned DOM extraction
  }

  return extractPrunedFallback(doc, baseUrl);
}
