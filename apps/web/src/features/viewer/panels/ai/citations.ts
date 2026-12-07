/**
 * Inline citations in AI answers (specs/viewer.md Phase 3). `ask_ai` numbers the excerpts it
 * puts in the prompt `[1]`…`[n]`, returns them as `sources`, and the model cites them in the
 * answer as `[n]`, `[1][3]` or `[2, 4]`. This file finds those marks (pure functions, unit-tested)
 * and turns them into `<cite>` elements in the Markdown tree (`remarkCitations`), which the AI
 * tab renders as numbered chips. A mark naming a source that doesn't exist is dropped.
 */

/** One excerpt the answer was written from (`AIConversation.sources`). */
export interface Source {
  /** 1-based, as the answer cites it. */
  index: number;
  /** 1-based page for PDF documents; null for saved web articles. */
  page: number | null;
  /** The excerpt, at most 650 characters. */
  text: string;
}

/** The longest passage "Ask" hands to the AI tab (the backend's MAX_QUOTE_CHARS default). */
export const MAX_QUOTE_CHARS = 2000;

/** Links in answers keep only http(s) and mailto addresses; anything else becomes plain text. */
export function safeUrl(url: string): string {
  return /^(https?:|mailto:)/i.test(url.trim()) ? url : "";
}

/** `[1]`, `[2, 3]`, `[1-3]`, `[1–3]`, with the space before it. */
const CITATION = /[ \t]?\[(\d{1,3}(?:\s*[,–-]\s*\d{1,3})*)\]/g;
/** A range like `[1-40]` would make a row of chips; longer ones are read as their ends. */
const MAX_RANGE = 10;

/** The numbers in a mark's brackets: "2, 4" → [2, 4]; "1-3" → [1, 2, 3]. No repeats, in order. */
export function citationNumbers(body: string): number[] {
  const out: number[] = [];
  for (const part of body.split(",")) {
    const range = part.split(/[–-]/).map((s) => Number(s.trim()));
    if (range.length === 2 && range[1] >= range[0] && range[1] - range[0] < MAX_RANGE) {
      for (let n = range[0]; n <= range[1]; n++) out.push(n);
    } else {
      out.push(...range);
    }
  }
  return [...new Set(out.filter((n) => Number.isInteger(n) && n > 0))];
}

export type CitationPart = string | { cite: number[] };

/**
 * `text` split into plain text and citations. Numbers that `valid` refuses are dropped, and a
 * mark left with none disappears with the space before it.
 */
export function splitCitations(text: string, valid: (n: number) => boolean): CitationPart[] {
  const parts: CitationPart[] = [];
  let last = 0;
  for (const m of text.matchAll(CITATION)) {
    const cite = citationNumbers(m[1]).filter(valid);
    const start = m.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    if (cite.length) parts.push({ cite });
    last = start + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  // Join neighbouring strings (a dropped mark leaves two).
  return parts.reduce<CitationPart[]>((acc, p) => {
    const prev = acc[acc.length - 1];
    if (typeof p === "string" && typeof prev === "string") acc[acc.length - 1] = prev + p;
    else acc.push(p);
    return acc;
  }, []);
}

/** Does the answer cite at least one of its `count` sources (outside code)? */
export function citesSources(markdown: string, count: number): boolean {
  if (!count) return false;
  const prose = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
  return splitCitations(prose, (n) => n <= count).some((p) => typeof p !== "string");
}

/** The answer as Markdown for the clipboard, with the sources it cites listed under it. */
export function answerAsMarkdown(markdown: string, sources: Source[]): string {
  const cited = new Set<number>();
  for (const p of splitCitations(markdown, (n) => n <= sources.length)) if (typeof p !== "string") p.cite.forEach((n) => cited.add(n));
  const list = sources
    .filter((s) => cited.has(s.index))
    .map((s) => {
      const body = s.text.length > 160 ? `${s.text.slice(0, 159).trimEnd()}…` : s.text;
      return s.page != null ? `[${s.index}] p. ${s.page}: “${body}”` : `[${s.index}]: “${body}”`;
    });
  return list.length ? `${markdown.trimEnd()}\n\nSources:\n${list.join("\n")}` : markdown;
}

const LIGATURES: Record<string, string> = {
  "\ufb00": "ff",
  "\ufb01": "fi",
  "\ufb02": "fl",
  "\ufb03": "ffi",
  "\ufb04": "ffl",
  "\ufb05": "st",
  "\ufb06": "st",
};

export function cleanExcerptForSearch(excerpt: string): string {
  return excerpt
    .replace(/^(?:…|\.\.\.)\s*/, "")
    .replace(/\s*(?:…|\.\.\.)$/, "")
    .replace(/[\ufb00-\ufb06]/g, (ch) => LIGATURES[ch] ?? ch)
    .replace(/[\u00ad\ufffe]/g, "")
    .replaceAll("\u0002", "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Escape regex metacharacters for EmbedPDF's `u`-mode portable regex engine. */
function escapeSearchRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Hyphen- and line-break-tolerant separator between anchor words (valid in `u`-mode and RE2). */
const ANCHOR_SEP = "[\\s\\u00ad\\u0002\\u2010-\\u2014-]+";
/** EmbedPDF's `validateSearchRegex` hard limit is 512 characters. */
const MAX_SEARCH_REGEX_LEN = 512;

function anchorRegex(words: readonly string[]): string {
  return words.map(escapeSearchRegex).join(ANCHOR_SEP);
}

/**
 * Build compact EmbedPDF `regex: true` bridge patterns (`startAnchor[\s\S]{0,maxSpan}?endAnchor`)
 * so a single search call spans the entire cited passage across line-end hyphens, footnote marks,
 * inline equations, and two-column wraps, returning exact per-line `SearchHit.segments`.
 *
 * Uses disjoint 3-word start/end anchors so a single hyphenated or OCR-noisy word near either
 * boundary can never defeat all anchor pairs.
 */
export function passageBridgePatterns(excerpt: string, anchorWords = 3): string[] {
  const trimmed = excerpt.trimEnd();
  const truncated = trimmed.endsWith("…") || trimmed.endsWith("...");
  const cleaned = cleanExcerptForSearch(trimmed);
  const all = cleaned.split(" ").filter(Boolean);
  const endBound = truncated ? all.length - 1 : all.length;
  if (endBound < anchorWords * 2 + 2) return [];

  const maxSpan = Math.min(1200, Math.max(160, Math.round(cleaned.length * 1.45)));
  const secondStart = Math.min(anchorWords, Math.max(0, endBound - anchorWords * 2));
  const secondEnd = Math.max(anchorWords, endBound - anchorWords * 2);
  const startOffsets = [0, secondStart];
  const endOffsets = [endBound - anchorWords, secondEnd];

  const starts = [...new Set(startOffsets)].map((s) => all.slice(s, s + anchorWords));
  const ends = [...new Set(endOffsets)].map((e) => all.slice(e, e + anchorWords));

  const patterns: string[] = [];
  const seen = new Set<string>();
  for (const sWords of starts) {
    if (sWords.length < anchorWords) continue;
    const sPat = anchorRegex(sWords);
    for (const eWords of ends) {
      if (eWords.length < anchorWords) continue;
      const ePat = anchorRegex(eWords);
      const pattern = `${sPat}[\\s\\S]{0,${maxSpan}}?${ePat}`;
      if (pattern.length <= MAX_SEARCH_REGEX_LEN && !seen.has(pattern)) {
        seen.add(pattern);
        patterns.push(pattern);
      }
    }
  }
  return patterns;
}

const SENTENCE_ABBR = new Set([
  "al", "fig", "figs", "eq", "eqs", "sec", "secs", "tab", "tabs", "ref", "refs",
  "dr", "prof", "mr", "mrs", "ms", "vs", "etc", "cf", "no", "vol", "pp", "ed", "eds",
  "e.g", "i.e", "u.s", "u.k",
]);

/**
 * Split a cleaned excerpt into complete sentences (>= 4 words each) for sentence-by-sentence
 * segment fallback when a full-passage match or start→end bridge is disrupted mid-chunk.
 */
export function passageSentences(excerpt: string): string[] {
  const cleaned = cleanExcerptForSearch(excerpt);
  if (!cleaned) return [];

  const out: string[] = [];
  const re = /([.!?])(["'\u201d\u2019)\]]*(?:\[\d+(?:\s*[,–-]\s*\d+)*\])?)\s+(?=[A-Z0-9"'\u201c\u2018([$])/g;
  let start = 0;
  for (const m of cleaned.matchAll(re)) {
    const punct = m[1];
    const punctIdx = m.index ?? 0;
    if (punct === ".") {
      const prevTokens = cleaned.slice(start, punctIdx).trim().split(/\s+/);
      const last = (prevTokens[prevTokens.length - 1] ?? "").replace(/^["'(\u201c\u2018[]+/, "").toLowerCase();
      if (!last || SENTENCE_ABBR.has(last) || (last.length === 1 && /[a-z]/i.test(last))) {
        continue;
      }
    }
    const piece = cleaned.slice(start, punctIdx + 1 + m[2].length).trim();
    if (piece.split(/\s+/).length >= 4) out.push(piece);
    start = punctIdx + m[0].length;
  }
  const tail = cleaned.slice(start).trim();
  if (tail && tail.split(/\s+/).length >= 4) out.push(tail);
  return out;
}

/**
 * The words a citation jump searches the page for, best first: starts with the clean opening
 * words (chunks begin on complete sentences), then index 1 (handles legacy mid-word chunks or
 * leading list numbers), then runs further in in case the start has symbols PDFium spells differently.
 */
export function passageQueries(excerpt: string, words = 6): string[] {
  const all = cleanExcerptForSearch(excerpt).split(/\s+/).filter(Boolean);
  if (all.length <= words) return all.length >= 2 ? [all.join(" ")] : [];
  const starts = [
    0,
    1,
    Math.min(words + 1, all.length - words),
    Math.max(0, all.length - words - 1),
  ];
  return [...new Set(starts.map((s) => all.slice(s, s + words).join(" ")))];
}

/**
 * The closing words of a long excerpt for spanning start→end in the same column.
 * Drops the final word when the excerpt was truncated with `…` (it may be cut mid-word),
 * and keeps the clean closing words when the excerpt ends on a complete sentence.
 */
export function passageEnd(excerpt: string, words = 6): string | null {
  const trimmed = excerpt.trimEnd();
  const truncated = trimmed.endsWith("…") || trimmed.endsWith("...");
  const all = cleanExcerptForSearch(trimmed).split(/\s+/).filter(Boolean);
  if (all.length < words * 2 + (truncated ? 2 : 1)) return null;
  return (truncated ? all.slice(-words - 1, -1) : all.slice(-words)).join(" ");
}

export interface PassageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Maximum vertical height (in PDF points, ~half a Letter/A4 page) for a unioned passage box. */
export const MAX_PASSAGE_SPAN_PT = 360;
/** Minimum horizontal overlap ratio required to consider start/end in the same text column. */
export const MIN_COLUMN_OVERLAP_RATIO = 0.3;

/**
 * Guard against unioning across columns or stray matches far down the page:
 * `end` must lie at or below `start`, share significant horizontal column overlap, and keep
 * the combined vertical span within a reasonable passage height.
 */
export function isSamePassageColumn(start: PassageRect, end: PassageRect): boolean {
  if (end.y < start.y) return false;
  const span = end.y + end.height - start.y;
  if (span <= 0 || span > MAX_PASSAGE_SPAN_PT) return false;
  const overlap = Math.min(start.x + start.width, end.x + end.width) - Math.max(start.x, end.x);
  const minWidth = Math.min(start.width, end.width);
  return minWidth > 0 && overlap >= MIN_COLUMN_OVERLAP_RATIO * minWidth;
}

/**
 * Merge adjacent or overlapping text segments on the same visual line (e.g. font/italic switches)
 * into clean, continuous per-line strips without merging across separate columns.
 */
export function mergeLineRects(rects: readonly PassageRect[]): PassageRect[] {
  const valid = rects.filter((r) => Number.isFinite(r.x) && Number.isFinite(r.y) && r.width > 0.5 && r.height > 0.5);
  if (valid.length <= 1) return valid.map((r) => ({ ...r }));

  // Sort by vertical center bucket then left-to-right so adjacent pieces on the same line meet.
  const sorted = [...valid].sort((a, b) => {
    const aMid = a.y + a.height / 2;
    const bMid = b.y + b.height / 2;
    const tol = Math.min(a.height, b.height) * 0.55;
    if (Math.abs(aMid - bMid) > tol) return aMid - bMid;
    return a.x - b.x;
  });

  const merged: PassageRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevMid = prev.y + prev.height / 2;
      const rMid = r.y + r.height / 2;
      const sameLine = Math.abs(prevMid - rMid) <= Math.min(prev.height, r.height) * 0.55;
      const gap = r.x - (prev.x + prev.width);
      // Only merge if adjacent/overlapping on the same line (gap <= 10pt keeps 2-column gaps separate).
      if (sameLine && gap <= 10 && gap >= -Math.max(prev.width, r.width)) {
        const x = Math.min(prev.x, r.x);
        const y = Math.min(prev.y, r.y);
        const right = Math.max(prev.x + prev.width, r.x + r.width);
        const bottom = Math.max(prev.y + prev.height, r.y + r.height);
        prev.x = x;
        prev.y = y;
        prev.width = right - x;
        prev.height = bottom - y;
        continue;
      }
    }
    merged.push({ ...r });
  }
  return merged;
}

/** Union bounding box of a list of rects (used for scrolling the camera to the passage). */
export function boundsOfRects(rects: readonly PassageRect[]): PassageRect | null {
  if (!rects.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

// --- The remark plugin -------------------------------------------------------------------------

/** The bits of an mdast node the plugin looks at (no dependency on @types/mdast). */
interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  data?: Record<string, unknown>;
}

/** Inside these, `[1]` is code or link text, not a citation. */
const SKIP = new Set(["inlineCode", "code", "link", "linkReference", "definition", "html"]);

/**
 * A remark plugin: every citation mark in the answer's text becomes `<cite data-sources="1,3">`
 * (rendered by the AI tab as chips), keeping only numbers from 1 to `count`.
 */
export function remarkCitations({ count }: { count: number }) {
  const valid = (n: number) => n >= 1 && n <= count;
  const walk = (node: MdNode) => {
    if (!node.children || SKIP.has(node.type)) return;
    node.children = node.children.flatMap((child): MdNode[] => {
      if (child.type !== "text" || !child.value) {
        walk(child);
        return [child];
      }
      return splitCitations(child.value, valid).map((p) =>
        typeof p === "string"
          ? { type: "text", value: p }
          : { type: "citation", children: [], data: { hName: "cite", hProperties: { dataSources: p.cite.join(",") } } },
      );
    });
  };
  return (tree: MdNode) => walk(tree);
}
