/**
 * Pure, instant 6-style client-side citation formatter for both academic papers
 * and blogs/web articles (APA, MLA, Chicago, IEEE, Harvard, BibTeX).
 *
 * Mirrors `apps/web/src/features/article/articleCitations.ts` and backend
 * `GenerateWebCitationView` so citations stay identical across web & extension
 * with zero network latency when switching styles.
 */
import type { CitationStyle } from '../shared/types/api';
import { normalizeDoi } from './academicMeta';

export const CITATION_STYLES: ReadonlyArray<{ id: CitationStyle; label: string }> = [
  { id: 'apa', label: 'APA' },
  { id: 'mla', label: 'MLA' },
  { id: 'chicago', label: 'Chicago' },
  { id: 'ieee', label: 'IEEE' },
  { id: 'harvard', label: 'Harvard' },
  { id: 'bibtex', label: 'BibTeX' },
];

export interface CitationInput {
  url: string;
  title: string;
  /** Either an array of author names or a comma/semicolon-separated string. */
  author?: string;
  authors?: string[];
  siteName?: string;
  domain?: string;
  publishedDate?: string;
  accessDate?: string;
  journal?: string;
  doi?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
}

const NAME_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv']);

/**
 * Parse author names cleanly whether given as `"First Last, Second Author"`,
 * `"Last, First; Other, Name"`, or an explicit `string[]`.
 */
export function parseAuthorList(input: { author?: string; authors?: string[] }): string[] {
  if (Array.isArray(input.authors) && input.authors.length > 0) {
    return input.authors.map((a) => a.trim()).filter(Boolean);
  }
  const raw = (input.author || '').trim();
  if (!raw) return [];
  if (raw.includes(';')) {
    return raw
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean);
  }
  return raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
}

function splitName(name: string): { last: string; given: string[]; suffix: string } {
  const trimmed = name.trim();
  // Support "Last, First Middle" (Highwire Press format)
  if (trimmed.includes(',')) {
    const [lastPart, restPart] = trimmed.split(',', 2);
    const given = (restPart || '').trim().split(/\s+/).filter(Boolean);
    return { last: lastPart.trim(), given, suffix: '' };
  }
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length <= 1) return { last: trimmed, given: [], suffix: '' };
  let suffix = '';
  if (tokens.length >= 3 && NAME_SUFFIXES.has(tokens[tokens.length - 1].toLowerCase())) {
    suffix = tokens.pop()!;
  }
  const last = tokens.pop()!;
  return { last, given: tokens, suffix };
}

function toFirstLast(name: string): string {
  const { last, given, suffix } = splitName(name);
  if (given.length === 0) return last;
  return `${given.join(' ')} ${last}${suffix ? ` ${suffix}` : ''}`;
}

function initials(given: string[]): string {
  return given
    .map((p) => (p.length === 2 && p.endsWith('.') ? p : `${p[0]}.`))
    .join(' ');
}

function formatLastInitials(name: string): string {
  const { last, given, suffix } = splitName(name);
  if (given.length === 0) return last;
  return `${last}, ${initials(given)}${suffix ? `, ${suffix}` : ''}`;
}

function formatLastFirst(name: string): string {
  const { last, given, suffix } = splitName(name);
  if (given.length === 0) return last;
  return `${last}, ${given.join(' ')}${suffix ? `, ${suffix}` : ''}`;
}

function formatInitialsLast(name: string): string {
  const { last, given, suffix } = splitName(name);
  if (given.length === 0) return last;
  return `${initials(given)} ${last}${suffix ? `, ${suffix}` : ''}`;
}

function sanitizeKey(text: string): string {
  const ascii = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const cleaned = ascii.toLowerCase().replace(/[^a-z0-9]/g, '');
  return cleaned || 'article';
}

function extractYear(pubDate: string): string {
  const match = /\b(\d{4})\b/.exec(pubDate);
  return match ? match[1] : '';
}

function domainOf(url: string, fallback = ''): string {
  if (fallback.trim()) return fallback.trim().replace(/^www\./i, '');
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function formatApaAuthors(authors: string[]): string {
  const fmt = authors.map(formatLastInitials);
  let res: string;
  if (fmt.length === 1) res = fmt[0];
  else if (fmt.length === 2) res = `${fmt[0]}, & ${fmt[1]}`;
  else if (fmt.length <= 20) res = `${fmt.slice(0, -1).join(', ')}, & ${fmt[fmt.length - 1]}`;
  else res = `${fmt.slice(0, 19).join(', ')}, ... ${fmt[fmt.length - 1]}`;
  return res.endsWith('.') ? res : `${res}.`;
}

/** Generate all 6 citation styles instantaneously client-side. */
export function formatAllCitations(input: CitationInput): Record<CitationStyle, string> {
  const url = (input.url || '').trim();
  const domain = domainOf(url, input.domain);
  const title = (input.title || '').trim() || domain || 'Untitled';
  const authors = parseAuthorList(input);
  const pubDate = (input.publishedDate || '').trim();
  const year = extractYear(pubDate);
  const accessDate = (input.accessDate || '').trim() || new Date().toISOString().slice(0, 10);
  const journal = (input.journal || '').trim();
  const container = journal || (input.siteName || '').trim() || domain;
  const doi = normalizeDoi(input.doi) || '';
  const volume = (input.volume || '').trim();
  const issue = (input.issue || '').trim();
  const pages = (input.pages || '').trim();
  const publisher = (input.publisher || '').trim();
  const link = doi ? `https://doi.org/${doi}` : url;

  // APA
  const apaParts: string[] = [];
  if (authors.length > 0) apaParts.push(formatApaAuthors(authors));
  apaParts.push(year ? `(${year}).` : pubDate ? `(${pubDate}).` : '(n.d.).');
  apaParts.push(`${title}.`);
  if (journal) {
    const jParts = [journal];
    if (volume) jParts.push(issue ? `${volume}(${issue})` : volume);
    if (pages) jParts.push(pages);
    apaParts.push(`${jParts.join(', ')}.`);
  } else if (container) {
    apaParts.push(`${container}.`);
  } else if (publisher) {
    apaParts.push(`${publisher}.`);
  }
  if (link) apaParts.push(link);

  // MLA
  const mlaParts: string[] = [];
  if (authors.length === 1) mlaParts.push(`${formatLastFirst(authors[0])}.`);
  else if (authors.length === 2) {
    mlaParts.push(`${formatLastFirst(authors[0])}, and ${toFirstLast(authors[1])}.`);
  } else if (authors.length > 2) {
    mlaParts.push(`${formatLastFirst(authors[0])}, et al.`);
  }
  mlaParts.push(`"${title}."`);
  const mlaMeta: string[] = [];
  if (container) mlaMeta.push(container);
  if (volume) mlaMeta.push(`vol. ${volume}`);
  if (issue) mlaMeta.push(`no. ${issue}`);
  if (pubDate) mlaMeta.push(pubDate);
  if (pages) mlaMeta.push(`pp. ${pages}`);
  if (mlaMeta.length > 0) mlaParts.push(`${mlaMeta.join(', ')},`);
  if (link) mlaParts.push(`${link}.`);

  // Chicago
  const chiParts: string[] = [];
  if (authors.length === 1) chiParts.push(`${formatLastFirst(authors[0])}.`);
  else if (authors.length === 2) {
    chiParts.push(`${formatLastFirst(authors[0])}, and ${toFirstLast(authors[1])}.`);
  } else if (authors.length === 3) {
    chiParts.push(
      `${formatLastFirst(authors[0])}, ${toFirstLast(authors[1])}, and ${toFirstLast(authors[2])}.`
    );
  } else if (authors.length > 3) {
    chiParts.push(`${formatLastFirst(authors[0])}, et al.`);
  }
  chiParts.push(`"${title}."`);
  if (journal) {
    let j = journal;
    if (volume) j += ` ${volume}${issue ? `, no. ${issue}` : ''}`;
    if (year) j += ` (${year})`;
    if (pages) j += `: ${pages}`;
    chiParts.push(`${j}.`);
  } else {
    if (container) chiParts.push(`${container}.`);
    if (pubDate) chiParts.push(`${pubDate}.`);
  }
  if (link) chiParts.push(`${link}.`);

  // IEEE
  const ieeeParts: string[] = [];
  if (authors.length > 0) {
    const fmt = authors.map(formatInitialsLast);
    if (fmt.length === 1) ieeeParts.push(`${fmt[0]},`);
    else if (fmt.length === 2) ieeeParts.push(`${fmt[0]} and ${fmt[1]},`);
    else if (fmt.length === 3) ieeeParts.push(`${fmt[0]}, ${fmt[1]}, and ${fmt[2]},`);
    else ieeeParts.push(`${fmt[0]} et al.,`);
  }
  ieeeParts.push(`"${title},"`);
  const ieeeMeta: string[] = [];
  if (container) ieeeMeta.push(container);
  if (volume) ieeeMeta.push(`vol. ${volume}`);
  if (issue) ieeeMeta.push(`no. ${issue}`);
  if (pages) ieeeMeta.push(`pp. ${pages}`);
  if (year) ieeeMeta.push(year);
  if (ieeeMeta.length > 0) ieeeParts.push(`${ieeeMeta.join(', ')}.`);
  if (doi) ieeeParts.push(`doi: ${doi}.`);
  else if (url) ieeeParts.push(`${url} (accessed: ${accessDate}).`);

  // Harvard
  const harvParts: string[] = [];
  if (authors.length > 0) {
    const fmt = authors.map(formatLastInitials);
    const aStr =
      fmt.length === 1
        ? fmt[0]
        : fmt.length === 2
          ? `${fmt[0]} and ${fmt[1]}`
          : `${fmt[0]} et al.`;
    harvParts.push(`${aStr} (${year || 'n.d.'})`);
  } else if (year) {
    harvParts.push(`(${year})`);
  }
  harvParts.push(`'${title}',`);
  if (journal) {
    let j = journal;
    if (volume) j += `, ${issue ? `${volume}(${issue})` : volume}`;
    if (pages) j += `, pp.${pages}`;
    harvParts.push(`${j}.`);
  } else if (container) {
    harvParts.push(`${container}.`);
  }
  if (doi) harvParts.push(`doi:${doi}.`);
  else if (url) harvParts.push(`Available at: ${url} (Accessed: ${accessDate}).`);

  // BibTeX
  const citeKey =
    authors.length > 0
      ? `${sanitizeKey(splitName(authors[0]).last)}${year}`
      : `${sanitizeKey(title).slice(0, 20)}${year}`;
  const entryType = journal || doi ? 'article' : 'online';
  const bibAuthors = authors.map(toFirstLast);
  const bibLines = [`@${entryType}{${citeKey},`, `  title = {${title}},`];
  if (bibAuthors.length > 0) bibLines.push(`  author = {${bibAuthors.join(' and ')}},`);
  if (year) bibLines.push(`  year = {${year}},`);
  if (journal) bibLines.push(`  journal = {${journal}},`);
  else if (container) bibLines.push(`  organization = {${container}},`);
  if (volume) bibLines.push(`  volume = {${volume}},`);
  if (issue) bibLines.push(`  number = {${issue}},`);
  if (pages) bibLines.push(`  pages = {${pages}},`);
  if (publisher) bibLines.push(`  publisher = {${publisher}},`);
  if (doi) bibLines.push(`  doi = {${doi}},`);
  if (url) bibLines.push(`  url = {${url}},`);
  if (!journal && !doi) bibLines.push(`  urldate = {${accessDate}},`);
  bibLines[bibLines.length - 1] = bibLines[bibLines.length - 1].replace(/,$/, '');
  bibLines.push('}');

  return {
    apa: apaParts.join(' '),
    mla: mlaParts.join(' '),
    chicago: chiParts.join(' '),
    ieee: ieeeParts.join(' '),
    harvard: harvParts.join(' '),
    bibtex: bibLines.join('\n'),
  };
}

export function formatCitation(input: CitationInput, style: CitationStyle): string {
  return formatAllCitations(input)[style];
}

export function buildBibtexFilename(title: string): string {
  const safe = sanitizeKey(title).slice(0, 48) || 'citation';
  return `${safe}.bib`;
}
