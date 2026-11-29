/**
 * The privacy page's table of contents: section ids from its Markdown, in order. A heading can
 * name its own id (`## Cookies and browser storage {#cookies}`); otherwise it gets a slug of its
 * text. Ids are unique (`-2`, `-3`, … for repeats). Pure, so it's unit-tested (`toc.test.ts`).
 */

export interface Heading {
  id: string;
  text: string;
}

const CUSTOM_ID = /\s*\{#([a-z0-9][a-z0-9-]*)\}\s*$/i;

/** "How it’s used" → "how-its-used". */
export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’'"“”]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "section";
}

/** A heading's text without its `{#id}`, and that id if it has one. */
export function splitHeading(raw: string): { text: string; id: string | null } {
  const match = raw.match(CUSTOM_ID);
  if (!match) return { text: raw.trim(), id: null };
  return { text: raw.slice(0, match.index).trim(), id: match[1].toLowerCase() };
}

/** Every `## ` heading in `markdown`, outside code fences, with a unique id. */
export function extractHeadings(markdown: string, level = 2): Heading[] {
  const prefix = `${"#".repeat(level)} `;
  const seen = new Map<string, number>();
  const out: Heading[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !line.startsWith(prefix)) continue;
    const { text, id } = splitHeading(line.slice(prefix.length));
    const base = id ?? slugify(text);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    out.push({ id: count === 1 ? base : `${base}-${count}`, text });
  }
  return out;
}
