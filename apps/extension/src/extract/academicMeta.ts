/**
 * Academic & article metadata extraction cascade + PDF URL resolvers.
 *
 * Priority order:
 *   1. Highwire Press (`citation_*` meta tags)
 *   2. JSON-LD (`ScholarlyArticle`, `BlogPosting`, `Article`, `NewsArticle`, `TechArticle`)
 *   3. Dublin Core (`DC.*` meta tags)
 *   4. OpenGraph (`og:*`, `article:*`), `<meta name="author">`, `<time datetime>`, DOM fallbacks
 *   5. Site-specific + generic `citation_pdf_url` PDF resolvers
 *
 * Pure TypeScript — operates on any `Document` + `url`, zero Chrome APIs.
 */
import type { AcademicMetadata } from '../shared/types/messages';
import type { ClassifierMetaSignals } from './pageClassifier';

export interface ExtractedMetaResult {
  title: string;
  canonicalUrl: string;
  authors: string[];
  authorString: string;
  description?: string;
  siteName?: string;
  publishedDate?: string;
  publicationYear?: number;
  pdfUrl: string | null;
  academic?: AcademicMetadata;
  classifierSignals: ClassifierMetaSignals;
}

const DOI_REGEX = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/;
const ARXIV_ID_REGEX = /\b(\d{4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)\b/i;

export function normalizeDoi(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  let value = raw.trim();
  if (!value) return undefined;
  value = value.replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').trim();
  value = value.replace(/[.,;)\]]+$/, '');
  const match = DOI_REGEX.exec(value);
  return match ? match[1] : undefined;
}

export function normalizeArxivId(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^arXiv:/i, '').replace(/\.pdf$/i, '');
  const match = ARXIV_ID_REGEX.exec(cleaned);
  return match ? match[1] : undefined;
}

export function stripArxivVersion(arxivId: string): string {
  return arxivId.replace(/v\d+$/i, '');
}

export function extractArxivIdFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'arxiv.org' && host !== 'www.arxiv.org' && host !== 'ar5iv.labs.arxiv.org') {
      return undefined;
    }
    const match = /^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/i.exec(parsed.pathname);
    if (!match) return undefined;
    return normalizeArxivId(decodeURIComponent(match[1]));
  } catch {
    return undefined;
  }
}

function resolveHttpUrl(raw: string | undefined | null, baseUrl: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.href;
  } catch {
    return null;
  }
}

function cleanText(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const normalized = raw.replace(/\s+/g, ' ').trim();
  return normalized || undefined;
}

function extractYearFromDate(raw?: string): number | undefined {
  if (!raw) return undefined;
  const match = /\b(1[4-9]\d{2}|20\d{2}|2100)\b/.exec(raw);
  if (!match) return undefined;
  const year = Number.parseInt(match[1], 10);
  return year >= 1400 && year <= 2100 ? year : undefined;
}

function normalizeDateString(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // ISO YYYY-MM-DD (strip time component if present)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  // Highwire Press YYYY/MM/DD or YYYY/M/D
  const slashMatch = /^(\d{4})\/(\d{1,2})(?:\/(\d{1,2}))?/.exec(trimmed);
  if (slashMatch) {
    const month = slashMatch[2].padStart(2, '0');
    return slashMatch[3]
      ? `${slashMatch[1]}-${month}-${slashMatch[3].padStart(2, '0')}`
      : `${slashMatch[1]}-${month}`;
  }
  // YYYY-MM or YYYY
  const yearMonthMatch = /^(\d{4})-(\d{1,2})$/.exec(trimmed);
  if (yearMonthMatch) {
    return `${yearMonthMatch[1]}-${yearMonthMatch[2].padStart(2, '0')}`;
  }
  if (/^\d{4}$/.test(trimmed)) {
    return trimmed;
  }
  // Try Date.parse for readable dates like "June 23, 2023"
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return trimmed.slice(0, 32);
}

/** Collect all `<meta>` tag contents indexed by lowercase `name` and `property`. */
function collectMetaMap(doc: Document): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const metas = doc.querySelectorAll('meta');
  for (let i = 0; i < metas.length; i += 1) {
    const meta = metas[i];
    const content = meta.getAttribute('content')?.trim();
    if (!content) continue;
    const key = (meta.getAttribute('name') || meta.getAttribute('property') || '')
      .trim()
      .toLowerCase();
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      existing.push(content);
    } else {
      map.set(key, [content]);
    }
  }
  return map;
}

function firstMeta(map: Map<string, string[]>, keys: string[]): string | undefined {
  for (const key of keys) {
    const vals = map.get(key.toLowerCase());
    if (vals && vals.length > 0 && vals[0]) {
      return cleanText(vals[0]);
    }
  }
  return undefined;
}

function allMeta(map: Map<string, string[]>, keys: string[]): string[] {
  const out: string[] = [];
  for (const key of keys) {
    const vals = map.get(key.toLowerCase());
    if (vals) {
      for (const v of vals) {
        const cleaned = cleanText(v);
        if (cleaned && !out.includes(cleaned)) out.push(cleaned);
      }
    }
  }
  return out;
}

interface ParsedJsonLd {
  types: string[];
  title?: string;
  authors: string[];
  publishedDate?: string;
  description?: string;
  siteName?: string;
  journal?: string;
  publisher?: string;
  doi?: string;
  volume?: string;
  issue?: string;
  pages?: string;
}

function flattenJsonLdNodes(value: unknown, out: Record<string, unknown>[]): void {
  if (!value) return;
  if (Array.isArray(value)) {
    for (const item of value) flattenJsonLdNodes(item, out);
    return;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj['@graph'])) {
      flattenJsonLdNodes(obj['@graph'], out);
    }
    out.push(obj);
  }
}

function readNodeTypes(node: Record<string, unknown>): string[] {
  const raw = node['@type'];
  if (typeof raw === 'string') return [raw];
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string');
  return [];
}

function extractJsonLdAuthors(raw: unknown): string[] {
  if (!raw) return [];
  if (typeof raw === 'string') {
    const cleaned = cleanText(raw);
    return cleaned ? [cleaned] : [];
  }
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => extractJsonLdAuthors(entry));
  }
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.name === 'string') {
      const cleaned = cleanText(obj.name);
      return cleaned ? [cleaned] : [];
    }
    const given = typeof obj.givenName === 'string' ? obj.givenName.trim() : '';
    const family = typeof obj.familyName === 'string' ? obj.familyName.trim() : '';
    const combined = `${given} ${family}`.trim();
    return combined ? [combined] : [];
  }
  return [];
}

function extractJsonLdDoi(node: Record<string, unknown>): string | undefined {
  const candidates: unknown[] = [node.identifier, node.sameAs, node.doi];
  for (const cand of candidates) {
    if (typeof cand === 'string') {
      const doi = normalizeDoi(cand);
      if (doi) return doi;
    } else if (Array.isArray(cand)) {
      for (const item of cand) {
        if (typeof item === 'string') {
          const doi = normalizeDoi(item);
          if (doi) return doi;
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const doi = normalizeDoi(String(obj.value ?? ''));
          if (doi) return doi;
        }
      }
    } else if (cand && typeof cand === 'object') {
      const obj = cand as Record<string, unknown>;
      const doi = normalizeDoi(String(obj.value ?? ''));
      if (doi) return doi;
    }
  }
  return undefined;
}

const RELEVANT_JSONLD_TYPES = new Set([
  'scholarlyarticle',
  'medicalscholarlyarticle',
  'blogposting',
  'article',
  'newsarticle',
  'techarticle',
  'report',
  'liveblogposting',
]);

function parseJsonLd(doc: Document): ParsedJsonLd {
  const result: ParsedJsonLd = { types: [], authors: [] };
  const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
  const nodes: Record<string, unknown>[] = [];

  for (let i = 0; i < scripts.length; i += 1) {
    const raw = scripts[i].textContent?.trim();
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      flattenJsonLdNodes(parsed, nodes);
    } catch {
      // Malformed JSON-LD block — skip cleanly
    }
  }

  for (const node of nodes) {
    const types = readNodeTypes(node);
    for (const t of types) {
      if (!result.types.includes(t)) result.types.push(t);
    }
    const isRelevant = types.some((t) => RELEVANT_JSONLD_TYPES.has(t.toLowerCase()));
    if (!isRelevant) continue;

    if (!result.title) {
      result.title = cleanText(
        (typeof node.headline === 'string' ? node.headline : undefined) ||
          (typeof node.name === 'string' ? node.name : undefined)
      );
    }
    if (result.authors.length === 0) {
      result.authors = extractJsonLdAuthors(node.author ?? node.creator);
    }
    if (!result.publishedDate) {
      const rawDate =
        (typeof node.datePublished === 'string' ? node.datePublished : undefined) ||
        (typeof node.dateCreated === 'string' ? node.dateCreated : undefined);
      result.publishedDate = normalizeDateString(rawDate);
    }
    if (!result.description && typeof node.description === 'string') {
      result.description = cleanText(node.description);
    }
    if (!result.doi) {
      result.doi = extractJsonLdDoi(node);
    }
    if (!result.publisher && node.publisher && typeof node.publisher === 'object') {
      const pub = node.publisher as Record<string, unknown>;
      if (typeof pub.name === 'string') {
        result.publisher = cleanText(pub.name);
        result.siteName = result.siteName ?? result.publisher;
      }
    }
    if (!result.journal && node.isPartOf && typeof node.isPartOf === 'object') {
      const part = node.isPartOf as Record<string, unknown>;
      if (typeof part.name === 'string') {
        result.journal = cleanText(part.name);
      }
      if (typeof part.volumeNumber === 'string' || typeof part.volumeNumber === 'number') {
        result.volume = String(part.volumeNumber);
      }
      if (typeof part.issueNumber === 'string' || typeof part.issueNumber === 'number') {
        result.issue = String(part.issueNumber);
      }
    }
    if (!result.pages) {
      const start = node.pageStart !== undefined ? String(node.pageStart) : '';
      const end = node.pageEnd !== undefined ? String(node.pageEnd) : '';
      if (start && end) result.pages = `${start}-${end}`;
      else if (typeof node.pagination === 'string') result.pages = cleanText(node.pagination);
    }
  }

  return result;
}

/** Normalize "Last, First" -> "First Last" when helpful? Keep original clean strings; deduplicate. */
function dedupeAuthors(authors: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of authors) {
    const cleaned = cleanText(raw);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

/**
 * Rewrite known publisher HTML-wrapper PDF URLs (e.g. Wiley `/doi/pdf/` or `/doi/epdf/`)
 * into their actual raw PDF stream URL (`/doi/pdfdirect/...`).
 */
export function rewriteKnownWrapperPdfUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'onlinelibrary.wiley.com' || host.endsWith('.onlinelibrary.wiley.com')) {
      const match = /^\/doi\/(?:pdf|epdf|abs|full)\/(10\.[^?#]+)/i.exec(parsed.pathname);
      if (match) {
        return `${parsed.origin}/doi/pdfdirect/${match[1]}?download=true`;
      }
    }
  } catch {
    // Keep original URL on parse error
  }
  return rawUrl;
}

const EMBEDDED_PDF_URL_HINT =
  /(?:\.pdf(?:$|[?#])|\/pdfdirect\/|\/pdfft(?:$|[?#])|\/getPDF|\/stampPDF|\/pdf\/|[?&]download=true|[?&]format=pdf)/i;

const ANTI_BOT_HTML_SIGNAL =
  /(?:cf-turnstile|challenge-platform|cdn-cgi\/challenge|g-recaptcha|h-captcha|just a moment\.\.\.)/i;

function decodeHtmlAttr(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&#38;/g, '&')
    .replace(/&quot;/gi, '"')
    .trim();
}

/**
 * Inspect the live DOM for an embedded PDF viewer (`<embed type="application/pdf">`,
 * `<object type="application/pdf">`, `<iframe src="...pdf...">`, or Wiley `pdfdirect` links).
 */
export function findEmbeddedPdfUrlInDom(doc: Document, baseUrl: string): string | null {
  const embed = doc.querySelector<HTMLEmbedElement>('embed[type*="pdf" i][src]');
  const embedUrl = resolveHttpUrl(embed?.getAttribute('src'), baseUrl);
  if (embedUrl) return rewriteKnownWrapperPdfUrl(embedUrl);

  const obj = doc.querySelector<HTMLObjectElement>('object[type*="pdf" i][data]');
  const objUrl = resolveHttpUrl(obj?.getAttribute('data'), baseUrl);
  if (objUrl) return rewriteKnownWrapperPdfUrl(objUrl);

  const iframes = doc.querySelectorAll<HTMLIFrameElement>('iframe[src]');
  for (let i = 0; i < iframes.length; i += 1) {
    const src = resolveHttpUrl(iframes[i].getAttribute('src'), baseUrl);
    if (src && src !== baseUrl && EMBEDDED_PDF_URL_HINT.test(src)) {
      return rewriteKnownWrapperPdfUrl(src);
    }
  }

  const pdfDirectLink = doc.querySelector<HTMLAnchorElement>('a[href*="/doi/pdfdirect/"]');
  const directUrl = resolveHttpUrl(pdfDirectLink?.getAttribute('href'), baseUrl);
  if (directUrl) return directUrl;

  return null;
}

/**
 * Pure (DOMParser-free, safe in MV3 Service Workers) 1-hop extractor for publisher HTML
 * PDF-viewer wrapper pages (e.g. Wiley `/doi/pdf/` embedding `/doi/pdfdirect/`, IEEE `stamp.jsp`).
 * Refuses to follow anti-bot / CAPTCHA challenge pages.
 */
export function extractEmbeddedPdfUrlFromHtml(html: string, baseUrl: string): string | null {
  if (!html || !baseUrl) return null;
  const snippet = html.slice(0, 65_536);
  if (ANTI_BOT_HTML_SIGNAL.test(snippet)) return null;

  const tryResolve = (rawAttr: string | undefined): string | null => {
    if (!rawAttr) return null;
    const resolved = resolveHttpUrl(decodeHtmlAttr(rawAttr), baseUrl);
    if (!resolved) return null;
    const rewritten = rewriteKnownWrapperPdfUrl(resolved);
    return rewritten !== baseUrl ? rewritten : null;
  };

  // 1. <embed ... type="application/pdf" ... src="..."> (any attribute order)
  const embedTags = snippet.match(/<embed\b[^>]*>/gi) ?? [];
  for (const tag of embedTags) {
    if (!/type\s*=\s*["'][^"']*application\/pdf[^"']*["']/i.test(tag)) continue;
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag);
    const resolved = tryResolve(srcMatch?.[1]);
    if (resolved) return resolved;
  }

  // 2. <object ... type="application/pdf" ... data="...">
  const objectTags = snippet.match(/<object\b[^>]*>/gi) ?? [];
  for (const tag of objectTags) {
    if (!/type\s*=\s*["'][^"']*application\/pdf[^"']*["']/i.test(tag)) continue;
    const dataMatch = /\bdata\s*=\s*["']([^"']+)["']/i.exec(tag);
    const resolved = tryResolve(dataMatch?.[1]);
    if (resolved) return resolved;
  }

  // 3. <iframe ... src="..."> pointing to a PDF stream
  const iframeTags = snippet.match(/<iframe\b[^>]*>/gi) ?? [];
  for (const tag of iframeTags) {
    const srcMatch = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(tag);
    const resolved = tryResolve(srcMatch?.[1]);
    if (resolved && EMBEDDED_PDF_URL_HINT.test(resolved)) {
      return resolved;
    }
  }

  // 4. <meta http-equiv="refresh" content="0;url=..."> pointing to a PDF stream
  const metaTags = snippet.match(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    const urlMatch = /url\s*=\s*([^"';\s>]+)/i.exec(tag);
    const resolved = tryResolve(urlMatch?.[1]);
    if (resolved && EMBEDDED_PDF_URL_HINT.test(resolved)) {
      return resolved;
    }
  }

  return null;
}

/**
 * Resolve the direct PDF URL for an academic paper page from embedded PDF viewers,
 * Highwire Press metadata, deterministic platform rules, or DOM PDF links.
 */
export function resolveAcademicPdfUrl(
  url: string,
  doc?: Document | null,
  citationPdfUrl?: string | null
): string | null {
  // 1. Direct PDF URL itself
  if (/\.pdf(?:$|[?#])/i.test(url) || /^https?:\/\/(?:www\.)?arxiv\.org\/pdf\//i.test(url)) {
    return url;
  }

  // 2. Already on an HTML PDF viewer wrapper page (e.g. Wiley /doi/pdf/, IEEE stamp.jsp)
  if (doc) {
    const fromEmbedded = findEmbeddedPdfUrlInDom(doc, url);
    if (fromEmbedded) return fromEmbedded;
  }

  // 3. Explicit Highwire Press `citation_pdf_url` (rewriting known HTML wrappers like Wiley)
  const fromMeta = resolveHttpUrl(citationPdfUrl, url);
  if (fromMeta) return rewriteKnownWrapperPdfUrl(fromMeta);

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  const path = parsed.pathname;

  // 3b. Wiley Online Library (*.onlinelibrary.wiley.com)
  if (host === 'onlinelibrary.wiley.com' || host.endsWith('.onlinelibrary.wiley.com')) {
    const match = /^\/doi\/(?:pdfdirect|pdf|epdf|abs|full)\/(10\.[^?#]+)/i.exec(path);
    if (match) {
      return `${parsed.origin}/doi/pdfdirect/${match[1]}?download=true`;
    }
  }

  // 3c. IEEE Xplore (`ieeexplore.ieee.org/document/<arnumber>` -> `stamp.jsp`, unwrapped in 1 hop)
  if (host === 'ieeexplore.ieee.org') {
    const match = /^\/(?:abstract\/)?document\/(\d+)/i.exec(path);
    if (match) {
      return `https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=${match[1]}`;
    }
  }

  // 3d. ScienceDirect (`sciencedirect.com/science/article/.../pii/<PII>`)
  if (host === 'sciencedirect.com') {
    if (doc) {
      const domPdf = doc.querySelector<HTMLAnchorElement>('a[href*="/pdfft"], a.PdfLink[href]');
      const resolved = resolveHttpUrl(domPdf?.getAttribute('href'), url);
      if (resolved) return resolved;
    }
    const piiMatch = /^\/science\/article\/(?:(?:abs|pii)\/)*(?:pii\/)?([A-Z0-9]+)/i.exec(path);
    if (piiMatch) {
      return `https://www.sciencedirect.com/science/article/pii/${piiMatch[1]}/pdfft?isDTMRedir=true&download=true`;
    }
  }

  // 3. arXiv & ar5iv
  const arxivId = extractArxivIdFromUrl(url);
  if (arxivId) {
    return `https://arxiv.org/pdf/${arxivId}.pdf`;
  }

  // 4. bioRxiv / medRxiv
  if (host === 'biorxiv.org' || host === 'medrxiv.org') {
    const cleanPath = path.replace(/\/+$/, '').replace(/\.full(?:\.pdf)?$/i, '');
    if (cleanPath.startsWith('/content/')) {
      return `${parsed.origin}${cleanPath}.full.pdf`;
    }
  }

  // 5. OpenReview
  if (host === 'openreview.net' && path === '/forum') {
    const id = parsed.searchParams.get('id');
    if (id) return `https://openreview.net/pdf?id=${encodeURIComponent(id)}`;
  }

  // 6. ACL Anthology
  if (host === 'aclanthology.org') {
    const match = /^\/([A-Za-z0-9][A-Za-z0-9._-]+)\/?$/.exec(path);
    if (match) return `https://aclanthology.org/${match[1]}.pdf`;
  }

  // 7. Nature
  if (host === 'nature.com') {
    const match = /^\/articles\/([^/?#]+?)(?:\.pdf)?\/?$/.exec(path);
    if (match) return `https://www.nature.com/articles/${match[1]}.pdf`;
  }

  // 8. Springer Link
  if (host === 'link.springer.com') {
    const match = /^\/article\/(10\.[^?#]+)/.exec(path);
    if (match) return `https://link.springer.com/content/pdf/${match[1]}.pdf`;
  }

  // 9. ACM Digital Library
  if (host === 'dl.acm.org') {
    const match = /^\/doi\/(?:abs\/|full\/)?(10\.[^?#]+)/.exec(path);
    if (match) return `https://dl.acm.org/doi/pdf/${match[1]}`;
  }

  // 10. PLOS
  if (host === 'journals.plos.org') {
    const doi = parsed.searchParams.get('id');
    const journalMatch = /^\/([^/]+)\/article/.exec(path);
    if (doi && journalMatch) {
      return `${parsed.origin}/${journalMatch[1]}/article/file?id=${encodeURIComponent(doi)}&type=printable`;
    }
  }

  // 11. Frontiers
  if (host === 'frontiersin.org') {
    const match = /^(\/(?:journals\/[^/]+\/)?articles\/[^/]+\/[^/]+)\/full\/?$/.exec(path);
    if (match) return `${parsed.origin}${match[1]}/pdf`;
  }

  // 12. PMC (PubMed Central)
  if (host === 'pmc.ncbi.nlm.nih.gov') {
    if (doc) {
      const domPdf = doc.querySelector<HTMLAnchorElement>('a[href*="/pdf/"], a[href$=".pdf"]');
      const resolved = resolveHttpUrl(domPdf?.getAttribute('href'), url);
      if (resolved) return resolved;
    }
    const pmcMatch = /^\/articles\/(PMC\d+)/i.exec(path);
    if (pmcMatch) return `${parsed.origin}/articles/${pmcMatch[1]}/pdf/`;
  }

  // 13. PubMed — inspect DOM for free PMC full-text link or direct PDF link
  if (host === 'pubmed.ncbi.nlm.nih.gov' && doc) {
    const pmcLink = doc.querySelector<HTMLAnchorElement>(
      'a[href*="pmc.ncbi.nlm.nih.gov/articles/PMC"], a[href*="ncbi.nlm.nih.gov/pmc/articles/PMC"]'
    );
    if (pmcLink) {
      const pmcHref = pmcLink.getAttribute('href') || '';
      const pmcMatch = /(PMC\d+)/i.exec(pmcHref);
      if (pmcMatch) {
        return `https://pmc.ncbi.nlm.nih.gov/articles/${pmcMatch[1]}/pdf/`;
      }
    }
  }

  // 14. Zenodo / Semantic Scholar / generic DOM PDF anchor fallback
  if ((host === 'zenodo.org' || host === 'semanticscholar.org') && doc) {
    const selectors =
      host === 'semanticscholar.org'
        ? 'a[data-test-id="paper-link"][href*=".pdf"], a[href*="arxiv.org/pdf/"], a[href$=".pdf"]'
        : 'a[href*="/files/"][href*=".pdf"], a[href$=".pdf"]';
    const link = doc.querySelector<HTMLAnchorElement>(selectors);
    const resolved = resolveHttpUrl(link?.getAttribute('href'), url);
    if (resolved) return resolved;
  }

  return null;
}

/**
 * Extract rich metadata for both academic papers and general blogs/articles.
 */
export function extractPageMetadata(doc: Document, url: string): ExtractedMetaResult {
  const meta = collectMetaMap(doc);
  const jsonLd = parseJsonLd(doc);

  const canonicalHref = doc.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href');
  const canonicalUrl = resolveHttpUrl(canonicalHref, url) || url;

  // 1. Highwire Press
  const hwTitle = firstMeta(meta, ['citation_title']);
  const hwAuthors = allMeta(meta, ['citation_author']);
  const hwDate = normalizeDateString(
    firstMeta(meta, ['citation_publication_date', 'citation_date', 'citation_online_date'])
  );
  const hwDoi = normalizeDoi(firstMeta(meta, ['citation_doi']));
  const hwArxivId =
    normalizeArxivId(firstMeta(meta, ['citation_arxiv_id'])) ?? extractArxivIdFromUrl(url);
  const hwJournal = firstMeta(meta, ['citation_journal_title', 'citation_conference_title']);
  const hwVolume = firstMeta(meta, ['citation_volume']);
  const hwIssue = firstMeta(meta, ['citation_issue']);
  const hwFirstPage = firstMeta(meta, ['citation_firstpage']);
  const hwLastPage = firstMeta(meta, ['citation_lastpage']);
  const hwPages =
    hwFirstPage && hwLastPage
      ? `${hwFirstPage}-${hwLastPage}`
      : hwFirstPage || undefined;
  const hwPublisher = firstMeta(meta, ['citation_publisher']);
  const hwAbstract = firstMeta(meta, ['citation_abstract']);
  const hwPdfUrl = firstMeta(meta, ['citation_pdf_url']);

  // 3. Dublin Core
  const dcTitle = firstMeta(meta, ['dc.title', 'dcterms.title']);
  const dcAuthors = allMeta(meta, ['dc.creator', 'dcterms.creator']);
  const dcDate = normalizeDateString(firstMeta(meta, ['dc.date', 'dcterms.issued', 'dcterms.created']));
  const dcDoi = normalizeDoi(firstMeta(meta, ['dc.identifier', 'dcterms.identifier']));
  const dcPublisher = firstMeta(meta, ['dc.publisher', 'dcterms.publisher']);
  const dcDescription = firstMeta(meta, ['dc.description', 'dcterms.abstract']);

  // 4. OpenGraph + standard meta + DOM fallbacks
  const ogType = firstMeta(meta, ['og:type']);
  const ogTitle = firstMeta(meta, ['og:title', 'twitter:title']);
  const ogSiteName = firstMeta(meta, ['og:site_name', 'application-name']);
  const ogDescription = firstMeta(meta, ['og:description', 'description', 'twitter:description']);
  const ogAuthors = allMeta(meta, ['article:author', 'author']);
  const ogPublished = normalizeDateString(
    firstMeta(meta, ['article:published_time', 'pubdate', 'publish-date', 'date'])
  );

  // DOM fallbacks for blogs
  const timeDatetime = normalizeDateString(
    doc.querySelector('article time[datetime], main time[datetime], time[datetime]')?.getAttribute('datetime') ??
      undefined
  );
  const domAuthor = cleanText(
    doc.querySelector('[rel="author"], [itemprop="author"] [itemprop="name"], [itemprop="author"], .author-name, .byline-author')
      ?.textContent
  );

  const domH1 = cleanText(doc.querySelector('article h1, main h1, h1')?.textContent);
  const docTitle = cleanText(doc.title);

  // Merge by priority: Highwire -> JSON-LD -> Dublin Core -> OpenGraph -> DOM
  const title =
    hwTitle ||
    jsonLd.title ||
    dcTitle ||
    ogTitle ||
    domH1 ||
    docTitle ||
    'Untitled';

  // Filter out URL-shaped `article:author` values (e.g. Facebook profile URLs) unless nothing else exists
  const cleanOgAuthors = ogAuthors.filter((a) => !/^https?:\/\//i.test(a));
  const authors = dedupeAuthors(
    hwAuthors.length > 0
      ? hwAuthors
      : jsonLd.authors.length > 0
        ? jsonLd.authors
        : dcAuthors.length > 0
          ? dcAuthors
          : cleanOgAuthors.length > 0
            ? cleanOgAuthors
            : domAuthor
              ? [domAuthor]
              : []
  );

  const domDoiHref = doc
    .querySelector<HTMLAnchorElement>(
      'a.doi[href*="doi.org/"], a[data-testid="doi-link"][href*="doi.org/"], .stats-document-abstract-doi a[href*="doi.org/"]'
    )
    ?.getAttribute('href');
  const domDoi = normalizeDoi(domDoiHref);

  const publishedDate = hwDate || jsonLd.publishedDate || dcDate || ogPublished || timeDatetime;
  const publicationYear = extractYearFromDate(publishedDate);
  const doi = hwDoi || jsonLd.doi || dcDoi || domDoi;
  const journal = hwJournal || jsonLd.journal;
  const volume = hwVolume || jsonLd.volume;
  const issue = hwIssue || jsonLd.issue;
  const pages = hwPages || jsonLd.pages;
  const publisher = hwPublisher || jsonLd.publisher || dcPublisher;
  const description = hwAbstract || jsonLd.description || dcDescription || ogDescription;
  const siteName = ogSiteName || journal || jsonLd.siteName || publisher;
  const pdfUrl = resolveAcademicPdfUrl(url, doc, hwPdfUrl);

  const hasAcademicFields = Boolean(
    doi || hwArxivId || journal || volume || issue || pages || hwPdfUrl || pdfUrl
  );

  const academic: AcademicMetadata | undefined = hasAcademicFields
    ? {
        doi,
        arxivId: hwArxivId,
        authors: authors.length > 0 ? authors : undefined,
        journal,
        volume,
        issue,
        pages,
        publisher,
        publicationYear,
        publicationDate: publishedDate,
        abstract: hwAbstract,
        pdfUrl: pdfUrl ?? undefined,
      }
    : undefined;

  return {
    title,
    canonicalUrl,
    authors,
    authorString: authors.join(', '),
    description,
    siteName,
    publishedDate,
    publicationYear,
    pdfUrl,
    academic,
    classifierSignals: {
      ogType,
      jsonLdTypes: jsonLd.types,
      hasCitationPdfUrl: Boolean(hwPdfUrl),
      hasCitationTitle: Boolean(hwTitle),
      hasCitationDoi: Boolean(hwDoi),
      hasCitationArxivId: Boolean(hwArxivId),
    },
  };
}
