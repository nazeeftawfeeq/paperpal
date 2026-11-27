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
  /** 1-based page. */
  page: number;
  /** The excerpt, at most 500 characters. */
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
    .map((s) => `[${s.index}] p. ${s.page}: “${s.text.length > 160 ? `${s.text.slice(0, 159).trimEnd()}…` : s.text}”`);
  return list.length ? `${markdown.trimEnd()}\n\nSources:\n${list.join("\n")}` : markdown;
}

/**
 * The words a citation jump searches the page for, best first: a run of words from the start of
 * the excerpt (skipping its first word, which a chunk may have cut in half), then runs further in,
 * in case the start has characters the PDF's text layer spells differently.
 */
export function passageQueries(excerpt: string, words = 6): string[] {
  const all = excerpt.replace(/…$/, "").split(/\s+/).filter(Boolean);
  if (all.length <= words) return all.length >= 2 ? [all.join(" ")] : [];
  const starts = [1, Math.min(words + 1, all.length - words), Math.max(0, all.length - words - 1)];
  return [...new Set(starts.map((s) => all.slice(s, s + words).join(" ")))];
}

/** The last words of the excerpt (its final word left out: the excerpt may end mid-word). */
export function passageEnd(excerpt: string, words = 6): string | null {
  const all = excerpt.replace(/…$/, "").split(/\s+/).filter(Boolean);
  if (all.length < words * 2 + 2) return null;
  return all.slice(-words - 1, -1).join(" ");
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
