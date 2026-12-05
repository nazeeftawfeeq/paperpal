/**
 * Duplicate matcher against the cached `LibraryIndex` (`documents` + `web_clips`).
 *
 * Matches in priority order:
 *   1. Normalized DOI (strips `https://doi.org/`, `doi:`, lowercased)
 *   2. Normalized arXiv ID (strips version suffix `vN`, checks both `url` and `doi` `10.48550/arXiv.*`)
 *   3. Canonicalized URL (lowercase host, strips `www.`, hash, trailing slash, tracking params)
 *   4. Normalized title (>= 15 chars to prevent false positives on short titles)
 *
 * Pure TypeScript — zero Chrome APIs.
 */
import type { LibraryIndex } from '../shared/types/api';
import {
  extractArxivIdFromUrl,
  normalizeArxivId,
  normalizeDoi,
  stripArxivVersion,
} from './academicMeta';

export interface DuplicateMatch {
  kind: 'document' | 'article';
  id: number;
  title: string;
  folder: number | null;
  matchedBy: 'doi' | 'arxiv' | 'url' | 'title';
}

export interface DuplicateQuery {
  url: string;
  canonicalUrl?: string;
  pdfUrl?: string | null;
  title?: string;
  doi?: string;
  arxivId?: string;
}

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'source',
  's',
  'si',
  'igshid',
]);

const MIN_TITLE_MATCH_CHARS = 15;

export function normalizeUrlForMatch(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '') || '/';
    const keptParams: Array<[string, string]> = [];
    parsed.searchParams.forEach((value, key) => {
      const lowerKey = key.toLowerCase();
      if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) return;
      keptParams.push([lowerKey, value]);
    });
    keptParams.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const query = keptParams.length > 0
      ? `?${keptParams.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`
      : '';
    return `${host}${path}${query}`;
  } catch {
    return null;
  }
}

export function normalizeTitleForMatch(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function extractBaseArxivId(input: {
  arxivId?: string;
  doi?: string;
  url?: string | null;
}): string | undefined {
  if (input.arxivId) {
    const norm = normalizeArxivId(input.arxivId);
    if (norm) return stripArxivVersion(norm).toLowerCase();
  }
  if (input.doi) {
    const doiMatch = /^10\.48550\/arxiv\.(.+)$/i.exec(normalizeDoi(input.doi) || '');
    if (doiMatch) {
      const norm = normalizeArxivId(doiMatch[1]);
      if (norm) return stripArxivVersion(norm).toLowerCase();
    }
  }
  if (input.url) {
    const fromUrl = extractArxivIdFromUrl(input.url);
    if (fromUrl) return stripArxivVersion(fromUrl).toLowerCase();
  }
  return undefined;
}

/**
 * Find an existing paper (`document`) or saved article (`article`) in `index` matching `query`.
 */
export function findDuplicateInIndex(
  query: DuplicateQuery,
  index: LibraryIndex | null | undefined
): DuplicateMatch | null {
  if (!index) return null;

  const queryDoi = normalizeDoi(query.doi)?.toLowerCase();
  const queryArxiv =
    extractBaseArxivId({ arxivId: query.arxivId, doi: query.doi, url: query.url }) ??
    extractBaseArxivId({ url: query.canonicalUrl }) ??
    extractBaseArxivId({ url: query.pdfUrl });

  const queryUrls = new Set<string>();
  for (const candidate of [query.url, query.canonicalUrl, query.pdfUrl]) {
    const norm = normalizeUrlForMatch(candidate);
    if (norm) queryUrls.add(norm);
  }

  const queryTitle = normalizeTitleForMatch(query.title);
  const canMatchTitle = queryTitle.length >= MIN_TITLE_MATCH_CHARS;

  // Pass 1: DOI match against documents
  if (queryDoi) {
    for (const doc of index.documents) {
      const docDoi = normalizeDoi(doc.doi)?.toLowerCase();
      if (docDoi && docDoi === queryDoi) {
        return {
          kind: 'document',
          id: doc.id,
          title: doc.extracted_title || doc.title,
          folder: doc.folder,
          matchedBy: 'doi',
        };
      }
    }
  }

  // Pass 2: arXiv ID match against documents (then articles)
  if (queryArxiv) {
    for (const doc of index.documents) {
      const docArxiv = extractBaseArxivId({ doi: doc.doi, url: doc.url });
      if (docArxiv && docArxiv === queryArxiv) {
        return {
          kind: 'document',
          id: doc.id,
          title: doc.extracted_title || doc.title,
          folder: doc.folder,
          matchedBy: 'arxiv',
        };
      }
    }
    for (const clip of index.web_clips) {
      const clipArxiv = extractBaseArxivId({ url: clip.url });
      if (clipArxiv && clipArxiv === queryArxiv) {
        return {
          kind: 'article',
          id: clip.id,
          title: clip.title,
          folder: clip.folder,
          matchedBy: 'arxiv',
        };
      }
    }
  }

  // Pass 3: Canonical URL match (documents first, then articles)
  if (queryUrls.size > 0) {
    for (const doc of index.documents) {
      const docUrl = normalizeUrlForMatch(doc.url);
      if (docUrl && queryUrls.has(docUrl)) {
        return {
          kind: 'document',
          id: doc.id,
          title: doc.extracted_title || doc.title,
          folder: doc.folder,
          matchedBy: 'url',
        };
      }
    }
    for (const clip of index.web_clips) {
      const clipUrl = normalizeUrlForMatch(clip.url);
      if (clipUrl && queryUrls.has(clipUrl)) {
        return {
          kind: 'article',
          id: clip.id,
          title: clip.title,
          folder: clip.folder,
          matchedBy: 'url',
        };
      }
    }
  }

  // Pass 4: Normalized title match (documents first, then articles)
  if (canMatchTitle) {
    for (const doc of index.documents) {
      const docExtracted = normalizeTitleForMatch(doc.extracted_title);
      const docTitle = normalizeTitleForMatch(doc.title);
      if (docExtracted === queryTitle || docTitle === queryTitle) {
        return {
          kind: 'document',
          id: doc.id,
          title: doc.extracted_title || doc.title,
          folder: doc.folder,
          matchedBy: 'title',
        };
      }
    }
    for (const clip of index.web_clips) {
      if (normalizeTitleForMatch(clip.title) === queryTitle) {
        return {
          kind: 'article',
          id: clip.id,
          title: clip.title,
          folder: clip.folder,
          matchedBy: 'title',
        };
      }
    }
  }

  return null;
}
