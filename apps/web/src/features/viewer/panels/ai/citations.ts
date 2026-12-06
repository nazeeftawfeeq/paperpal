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

function cleanExcerptForSearch(excerpt: string): string {
  return excerpt
    .replace(/^(?:…|\.\.\.)\s*/, "")
    .replace(/\s*(?:…|\.\.\.)$/, "")
    .replace(/[\ufb00-\ufb06]/g, (ch) => LIGATURES[ch] ?? ch)
    .replace(/[\u00ad\ufffe]/g, "")
    .replaceAll("\u0002", "");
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
