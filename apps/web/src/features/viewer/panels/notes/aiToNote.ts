/**
 * Convert an AI answer (Markdown + numbered `sources`) into Tiptap `JSONContent` blocks for
 * "Save to notebook" (specs/viewer.md Phase 6). Pure functions so they are easy to unit-test
 * and guaranteed to produce valid nodes for our StarterKit + AnnotationQuote schema.
 */
import type { JSONContent } from "@tiptap/core";

import { safeUrl, splitCitations, type Source } from "../ai/citations";
import type { AIConversationData } from "../ai/types";
import { pageReferences } from "../shared";
import { annotationQuoteNodeJSON } from "./quote";

type Mark = { type: string; attrs?: Record<string, unknown> };

function textNode(text: string, marks?: Mark[]): JSONContent {
  return marks?.length ? { type: "text", text, marks } : { type: "text", text };
}

/** Parse inline Markdown (`code`, **bold**, *italic*, ~~strike~~, [link](url)) into Tiptap text nodes. */
function parseInline(input: string): JSONContent[] {
  const out: JSONContent[] = [];
  let i = 0;

  const pushPlain = (str: string) => {
    if (!str) return;
    const prev = out[out.length - 1];
    if (prev && prev.type === "text" && !prev.marks?.length) {
      prev.text = (prev.text ?? "") + str;
    } else {
      out.push(textNode(str));
    }
  };

  while (i < input.length) {
    // Inline code: `...`
    if (input[i] === "`") {
      const end = input.indexOf("`", i + 1);
      if (end > i + 1) {
        out.push(textNode(input.slice(i + 1, end), [{ type: "code" }]));
        i = end + 1;
        continue;
      }
    }

    // Link: [label](href)
    if (input[i] === "[") {
      const closeBracket = input.indexOf("]", i + 1);
      if (closeBracket > i + 1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = input.slice(i + 1, closeBracket);
          const rawHref = input.slice(closeBracket + 2, closeParen).trim();
          const href = safeUrl(rawHref);
          if (href) {
            out.push(textNode(label, [{ type: "link", attrs: { href } }]));
          } else {
            pushPlain(label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold: **...** or __...__
    if ((input[i] === "*" && input[i + 1] === "*") || (input[i] === "_" && input[i + 1] === "_")) {
      const delim = input.slice(i, i + 2);
      const end = input.indexOf(delim, i + 2);
      if (end > i + 2) {
        const inner = parseInline(input.slice(i + 2, end));
        for (const node of inner) {
          out.push({
            ...node,
            marks: [...(node.marks ?? []), { type: "bold" }],
          });
        }
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (input[i] === "~" && input[i + 1] === "~") {
      const end = input.indexOf("~~", i + 2);
      if (end > i + 2) {
        const inner = parseInline(input.slice(i + 2, end));
        for (const node of inner) {
          out.push({
            ...node,
            marks: [...(node.marks ?? []), { type: "strike" }],
          });
        }
        i = end + 2;
        continue;
      }
    }

    // Italic: *...* (avoid matching mid-word underscores)
    if (input[i] === "*" && input[i + 1] !== " ") {
      const end = input.indexOf("*", i + 1);
      if (end > i + 1 && input[end - 1] !== " ") {
        const inner = parseInline(input.slice(i + 1, end));
        for (const node of inner) {
          out.push({
            ...node,
            marks: [...(node.marks ?? []), { type: "italic" }],
          });
        }
        i = end + 1;
        continue;
      }
    }

    pushPlain(input[i]);
    i += 1;
  }

  return out;
}

function paragraph(text: string): JSONContent {
  const content = parseInline(text);
  return content.length ? { type: "paragraph", content } : { type: "paragraph" };
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Convert a Markdown string into an array of Tiptap StarterKit block nodes.
 * Supports headings (levels 1-3), paragraphs, bullet/ordered lists, blockquotes,
 * fenced code blocks, horizontal rules, and GFM tables (converted to clean bullet lists).
 */
export function markdownToTiptapBlocks(markdown: string): JSONContent[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^(`{3,})(.*)$/);
    if (fence) {
      const marker = fence[1];
      const language = fence[2].trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith(marker)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      const codeText = codeLines.join("\n");
      blocks.push({
        type: "codeBlock",
        ...(language ? { attrs: { language } } : {}),
        ...(codeText ? { content: [textNode(codeText)] } : {}),
      });
      continue;
    }

    // Horizontal rule
    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    // Heading (# through ######, clamped to 1-3 for StarterKit)
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const level = Math.min(3, heading[1].length);
      blocks.push({
        type: "heading",
        attrs: { level },
        content: parseInline(heading[2]),
      });
      i += 1;
      continue;
    }

    // Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      const inner = markdownToTiptapBlocks(quoteLines.join("\n"));
      if (inner.length) {
        blocks.push({ type: "blockquote", content: inner });
      }
      continue;
    }

    // GFM table (header row + separator row + body rows) → readable bullet list
    if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const items: JSONContent[] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitTableRow(lines[i]);
        const summary = cells
          .map((cell, idx) => (headers[idx] ? `**${headers[idx]}**: ${cell}` : cell))
          .filter(Boolean)
          .join(" · ");
        if (summary) {
          items.push({ type: "listItem", content: [paragraph(summary)] });
        }
        i += 1;
      }
      if (items.length) {
        blocks.push({ type: "bulletList", content: items });
      }
      continue;
    }

    // Bullet list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: JSONContent[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*[-*+]\s+/, "").trim();
        items.push({ type: "listItem", content: [paragraph(itemText)] });
        i += 1;
      }
      blocks.push({ type: "bulletList", content: items });
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const startMatch = line.match(/^\s*(\d+)\.\s+/);
      const start = startMatch ? Number(startMatch[1]) : 1;
      const items: JSONContent[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const itemText = lines[i].replace(/^\s*\d+\.\s+/, "").trim();
        items.push({ type: "listItem", content: [paragraph(itemText)] });
        i += 1;
      }
      blocks.push({
        type: "orderedList",
        ...(start !== 1 ? { attrs: { start } } : {}),
        content: items,
      });
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(`{3,})/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*(?:[-*_]\s*){3,}$/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length) {
      blocks.push(paragraph(paraLines.join(" ")));
    }
  }

  return blocks;
}

/** Drop invalid `[n]` citation marks (naming sources that don't exist) while keeping valid ones. */
function cleanCitationMarks(markdown: string, sourceCount: number): { cleaned: string; cited: Set<number> } {
  const cited = new Set<number>();
  if (sourceCount <= 0) return { cleaned: markdown, cited };

  const valid = (n: number) => n >= 1 && n <= sourceCount;
  // Preserve code blocks untouched while normalizing citation marks in prose.
  const segments = markdown.split(/(```[\s\S]*?```|`[^`]*`)/g);
  const cleaned = segments
    .map((seg, idx) => {
      if (idx % 2 === 1) return seg;
      return splitCitations(seg, valid)
        .map((part) => {
          if (typeof part === "string") return part;
          part.cite.forEach((n) => cited.add(n));
          return ` ${part.cite.map((n) => `[${n}]`).join("")}`;
        })
        .join("");
    })
    .join("");

  return { cleaned, cited };
}

/**
 * Turn an AI Q&A conversation into Tiptap blocks for the private notebook:
 * a heading with the question, the rich-text answer body, and clickable `annotationQuote`
 * cards for the cited sources (linking directly back to each source's page and passage).
 */
export function aiAnswerToNoteNodes(conversation: AIConversationData): JSONContent[] {
  const sources: Source[] = conversation.sources ?? [];
  const { cleaned, cited } = cleanCitationMarks(conversation.ai_response, sources.length);
  const nodes: JSONContent[] = [];

  const title = conversation.user_question.trim();
  if (title) {
    nodes.push({
      type: "heading",
      attrs: { level: 3 },
      content: [textNode(title)],
    });
  }

  const bodyBlocks = markdownToTiptapBlocks(cleaned);
  nodes.push(...bodyBlocks);

  if (sources.length > 0) {
    const selectedSources = cited.size > 0 ? sources.filter((s) => cited.has(s.index)) : sources;
    for (const source of selectedSources) {
      nodes.push(
        annotationQuoteNodeJSON({
          annotationId: "",
          pageIndex: Math.max(0, (source.page ?? 1) - 1),
          rect: null,
          kind: "quote",
          color: "",
          quote: source.text,
          comment: "",
          author: `Source [${source.index}]`,
        }),
      );
    }
  } else {
    const pages = pageReferences(conversation.ai_response, conversation.page_reference);
    if (pages.length > 0) {
      nodes.push({
        type: "paragraph",
        content: [textNode(`Sources: ${pages.map((p) => `p. ${p}`).join(", ")}`, [{ type: "italic" }])],
      });
    }
  }

  return nodes;
}
