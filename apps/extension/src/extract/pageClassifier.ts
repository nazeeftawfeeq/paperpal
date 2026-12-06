/**
 * Pure page classifier for PaperPal Chrome extension (specs/chrome-extension-revamp.md §3.3).
 *
 * Classifies any `(url, contentType?, meta?, proseSignals?)` into:
 * - `restricted`     (chrome://, edge://, about:, file://, etc.)
 * - `direct_pdf`     (PDF document / direct PDF URL)
 * - `academic_paper` (known academic platforms, `citation_pdf_url`, or `ScholarlyArticle`)
 * - `article`        (blogs & long-form reading passing clean article heuristics, excluding web apps)
 * - `general_web`    (everything else)
 *
 * Pure TypeScript — zero Chrome API dependencies and safe in Vitest/Node/jsdom.
 */
import type { PageKind } from '../shared/types/messages';

export interface ClassifierMetaSignals {
  ogType?: string | null;
  jsonLdTypes?: string[];
  hasCitationPdfUrl?: boolean;
  hasCitationTitle?: boolean;
  hasCitationDoi?: boolean;
  hasCitationArxivId?: boolean;
}

export interface ClassifierProseSignals {
  /** Whether an `<article>` or `<main>` container exists on the page. */
  hasArticleOrMain?: boolean;
  /** Whether an explicit `<article>` element exists. */
  hasArticleTag?: boolean;
  /** Word count across `<p>` elements in the primary container. */
  paragraphWords?: number;
  /** Ratio of anchor-text chars to total paragraph chars (0..1). */
  linkDensity?: number;
}

export interface ClassifyPageInput {
  url: string;
  contentType?: string | null;
  meta?: ClassifierMetaSignals;
  prose?: ClassifierProseSignals;
  /** Optional origins (e.g. PaperPal's own web origin) excluded from article detection. */
  excludedOrigins?: string[];
}

const DIRECT_PDF_URL_PATTERNS: RegExp[] = [
  /\.pdf(?:$|[?#])/i,
  /^https?:\/\/(?:www\.)?arxiv\.org\/pdf\//i,
  /^https?:\/\/openreview\.net\/pdf(?:\?|$)/i,
  /^https?:\/\/(?:www\.)?(?:bio|med)rxiv\.org\/content\/.+\.full\.pdf(?:$|[?#])/i,
  /^https?:\/\/aclanthology\.org\/[A-Za-z0-9][A-Za-z0-9._-]+\.pdf(?:$|[?#])/i,
];

const ACADEMIC_PAPER_URL_PATTERNS: RegExp[] = [
  /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|html)\//i,
  /^https?:\/\/ar5iv\.labs\.arxiv\.org\/html\//i,
  /^https?:\/\/(?:www\.)?(?:bio|med)rxiv\.org\/content\//i,
  /^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+/i,
  /^https?:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC\d+/i,
  /^https?:\/\/openreview\.net\/forum/i,
  /^https?:\/\/(?:www\.)?semanticscholar\.org\/paper\//i,
  /^https?:\/\/aclanthology\.org\/[A-Za-z0-9][A-Za-z0-9._-]+\/?(?:[?#].*)?$/i,
  /^https?:\/\/ieeexplore\.ieee\.org\/(?:abstract\/)?document\/\d+/i,
  /^https?:\/\/ieeexplore\.ieee\.org\/stamp\/stamp\.jsp/i,
  /^https?:\/\/(?:www\.)?nature\.com\/articles\//i,
  /^https?:\/\/(?:www\.)?sciencedirect\.com\/science\/article\//i,
  /^https?:\/\/link\.springer\.com\/(?:article|chapter)\//i,
  /^https?:\/\/dl\.acm\.org\/doi\//i,
  /^https?:\/\/zenodo\.org\/records?\/\d+/i,
  /^https?:\/\/journals\.plos\.org\/[^/]+\/article/i,
  /^https?:\/\/(?:www\.)?frontiersin\.org\/(?:journals\/[^/]+\/)?articles\//i,
  /^https?:\/\/(?:[a-z0-9-]+\.)?onlinelibrary\.wiley\.com\/doi\//i,
];

/** Exact or suffix hostnames that are web apps, search engines, social feeds, or stores — never articles. */
const NON_READING_HOSTS: readonly string[] = [
  // PaperPal itself
  'paperpal.nazeef.dev',
  'paperpal-api.nazeef.dev',
  // Search engines & AI chat apps
  'google.com',
  'bing.com',
  'duckduckgo.com',
  'search.brave.com',
  'perplexity.ai',
  'chatgpt.com',
  'claude.ai',
  'gemini.google.com',
  'search.yahoo.com',
  'baidu.com',
  'yandex.com',
  // Email, chat, calendar, productivity & design web apps
  'mail.google.com',
  'calendar.google.com',
  'drive.google.com',
  'docs.google.com',
  'sheets.google.com',
  'slides.google.com',
  'meet.google.com',
  'outlook.live.com',
  'outlook.office.com',
  'outlook.office365.com',
  'mail.proton.me',
  'app.slack.com',
  'discord.com',
  'teams.microsoft.com',
  'web.whatsapp.com',
  'web.telegram.org',
  'notion.so',
  'linear.app',
  'figma.com',
  'trello.com',
  'asana.com',
  'airtable.com',
  'miro.com',
  'canva.com',
  // Video & social feeds
  'youtube.com',
  'youtu.be',
  'twitch.tv',
  'vimeo.com',
  'netflix.com',
  'x.com',
  'twitter.com',
  'instagram.com',
  'tiktok.com',
  'facebook.com',
  'threads.net',
  'pinterest.com',
  'linkedin.com',
  'reddit.com',
  // E-commerce, banking & cloud consoles
  'amazon.com',
  'ebay.com',
  'walmart.com',
  'etsy.com',
  'aliexpress.com',
  'paypal.com',
  'checkout.stripe.com',
  'console.aws.amazon.com',
  'console.cloud.google.com',
  'portal.azure.com',
  'dash.cloudflare.com',
  'vercel.com',
  'github.com',
  'gitlab.com',
  'bitbucket.org',
  'localhost',
  '127.0.0.1',
];

const NON_READING_HOST_SUFFIXES: readonly string[] = [
  '.atlassian.net',
  '.slack.com',
  '.google.com',
  '.amazon.com',
  '.amazon.co.uk',
  '.amazon.de',
  '.amazon.ca',
  '.amazon.in',
  '.myshopify.com',
];

/** Exceptions within blocked host suffixes that actually ARE long-form reading or papers. */
const READING_HOST_ALLOWLIST: readonly string[] = [
  'blog.google',
  'research.google',
  'ai.googleblog.com',
  'scholar.google.com', // Handled specially for inline links, not corner pill
];

const NON_READING_PATH_PATTERNS: RegExp[] = [
  /\/(?:cart|checkout|billing|login|signin|sign-in|signup|sign-up|register|oauth|settings|account|dashboard)(?:\/|$)/i,
  /^\/search(?:\/|$)/i,
];

const ARTICLE_JSONLD_TYPES = new Set([
  'article',
  'blogposting',
  'newsarticle',
  'techarticle',
  'report',
  'liveblogposting',
]);

const SCHOLARLY_JSONLD_TYPES = new Set([
  'scholarlyarticle',
  'medicalscholarlyarticle',
]);

export function isGoogleScholarUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return /^scholar\.google\.[a-z.]+$/i.test(parsed.hostname);
  } catch {
    return false;
  }
}

export function isNonReadingWebApp(url: string, excludedOrigins: string[] = []): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }

  const origin = parsed.origin.toLowerCase();
  if (excludedOrigins.some((o) => o.toLowerCase() === origin)) {
    return true;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (READING_HOST_ALLOWLIST.includes(host)) {
    // Google Scholar is never an "article" for the corner pill
    return isGoogleScholarUrl(url);
  }

  if (NON_READING_HOSTS.includes(host)) {
    return true;
  }

  if (NON_READING_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    return true;
  }

  if (NON_READING_PATH_PATTERNS.some((pattern) => pattern.test(parsed.pathname))) {
    return true;
  }

  return false;
}

export function classifyPage(input: ClassifyPageInput): PageKind {
  const { url, contentType, meta, prose, excludedOrigins } = input;
  if (!url) return 'restricted';

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'restricted';
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'restricted';
  }

  // 1. Direct PDF
  if (
    (contentType && contentType.toLowerCase().includes('application/pdf')) ||
    DIRECT_PDF_URL_PATTERNS.some((pattern) => pattern.test(url))
  ) {
    return 'direct_pdf';
  }

  // 2. Academic paper page (URL platform OR Highwire Press / ScholarlyArticle metadata)
  const jsonLdLower = (meta?.jsonLdTypes ?? []).map((t) => t.toLowerCase());
  const hasScholarlyJsonLd = jsonLdLower.some((t) => SCHOLARLY_JSONLD_TYPES.has(t));

  if (
    ACADEMIC_PAPER_URL_PATTERNS.some((pattern) => pattern.test(url)) ||
    meta?.hasCitationPdfUrl ||
    hasScholarlyJsonLd ||
    (meta?.hasCitationTitle && (meta?.hasCitationDoi || meta?.hasCitationArxivId))
  ) {
    return 'academic_paper';
  }

  // 3. Hard-excluded non-reading web apps, feeds, search engines, PaperPal itself
  if (isNonReadingWebApp(url, excludedOrigins)) {
    return 'general_web';
  }

  // Homepages (`/` with no clear single-article signal) are treated as general_web
  const isHomepage = parsed.pathname === '/' || parsed.pathname === '';
  const hasOgArticle = (meta?.ogType ?? '').trim().toLowerCase() === 'article';
  const hasArticleJsonLd = jsonLdLower.some((t) => ARTICLE_JSONLD_TYPES.has(t));
  const words = prose?.paragraphWords ?? 0;
  const linkDensity = prose?.linkDensity ?? 0;

  if (isHomepage && !prose?.hasArticleTag && !hasArticleJsonLd) {
    return 'general_web';
  }

  // 4. Positive article signals with minimum prose guard to prevent nav/stub false positives
  if (hasOgArticle || hasArticleJsonLd) {
    // If prose wasn't measured, trust explicit metadata; if measured, require real prose
    if (prose === undefined || (words >= 150 && linkDensity < 0.45)) {
      return 'article';
    }
    return 'general_web';
  }

  // Fallback prose heuristic (§3.3): <article> or <main> with >= 400 words across <p> and low link density
  if (prose?.hasArticleOrMain && words >= 400 && linkDensity < 0.35) {
    return 'article';
  }

  return 'general_web';
}

/**
 * Fast (< 5 ms), read-only DOM prose measurement for `savePill.ts` and `extract.ts`.
 * Counts words across `<p>` elements inside `<article>` / `<main>` (or `<body>` fallback)
 * and computes link-to-text density to filter out directory/index/feed pages.
 */
export function collectProseSignals(doc: Document): ClassifierProseSignals {
  const articleEl = doc.querySelector('article');
  const mainEl = articleEl ?? doc.querySelector('main, [role="main"]');
  const container = mainEl ?? doc.body;
  if (!container) {
    return { hasArticleOrMain: false, hasArticleTag: false, paragraphWords: 0, linkDensity: 0 };
  }

  const paragraphs = container.querySelectorAll('p');
  let totalWords = 0;
  let totalChars = 0;
  let linkChars = 0;

  const limit = Math.min(paragraphs.length, 150);
  for (let i = 0; i < limit; i += 1) {
    const p = paragraphs[i];
    const text = (p.textContent || '').trim();
    if (!text) continue;
    totalChars += text.length;
    totalWords += text.split(/\s+/).length;

    const links = p.querySelectorAll('a');
    for (let j = 0; j < links.length; j += 1) {
      linkChars += (links[j].textContent || '').trim().length;
    }
  }

  const linkDensity = totalChars > 0 ? Math.min(1, linkChars / totalChars) : 0;

  return {
    hasArticleOrMain: Boolean(mainEl),
    hasArticleTag: Boolean(articleEl),
    paragraphWords: totalWords,
    linkDensity,
  };
}
