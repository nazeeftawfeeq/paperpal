/**
 * Pure Tiptap JSON → Markdown serializer and helpers for exporting the private notebook
 * (specs/viewer.md Phase 5). Unit-tested in markdown.test.ts.
 */
import type { JSONContent } from "@tiptap/core";

import type { AnnotationKind } from "../../annotations/sync";
import { KIND_LABEL } from "../annotations/model";

const SAFE_LINK_RE = /^(https?:|mailto:)/i;

function wrapInlineCode(text: string): string {
  const matches = text.match(/`+/g);
  const maxRun = matches ? Math.max(...matches.map((m) => m.length)) : 0;
  const fence = "`".repeat(maxRun + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

function renderInline(nodes: JSONContent[] | undefined): string {
  if (!nodes?.length) return "";
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "  \n";
      if (node.type !== "text") return renderInline(node.content);
      let out = node.text ?? "";
      if (!out) return "";
      const marks = node.marks ?? [];
      const hasCode = marks.some((m) => m.type === "code");
      if (hasCode) {
        out = wrapInlineCode(out);
      }
      for (const mark of marks) {
        if (mark.type === "code") continue;
        if (mark.type === "bold") out = `**${out}**`;
        else if (mark.type === "italic") out = `*${out}*`;
        else if (mark.type === "strike") out = `~~${out}~~`;
        else if (mark.type === "underline") out = `<u>${out}</u>`;
        else if (mark.type === "link") {
          const href = typeof mark.attrs?.href === "string" ? mark.attrs.href.trim() : "";
          if (href && SAFE_LINK_RE.test(href)) {
            out = `[${out}](${href})`;
          }
        }
      }
      return out;
    })
    .join("");
}

function quoteLines(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.length ? `> ${line}` : ">"))
    .join("\n");
}

function renderAnnotationQuote(node: JSONContent): string {
  const attrs = (node.attrs ?? {}) as Record<string, unknown>;
  const page = typeof attrs.pageIndex === "number" ? attrs.pageIndex + 1 : 1;
  const rawKind = typeof attrs.kind === "string" ? attrs.kind : "highlight";
  const kindLabel = rawKind === "quote" ? "Quote" : KIND_LABEL[(rawKind in KIND_LABEL ? rawKind : "highlight") as AnnotationKind];
  const quote = typeof attrs.quote === "string" ? attrs.quote.trim() : "";
  const comment = typeof attrs.comment === "string" ? attrs.comment.trim() : "";
  const author = typeof attrs.author === "string" ? attrs.author.trim() : "";
  const by = author ? ` (${author})` : "";

  if (quote) {
    const block = `${quoteLines(quote)}\n>\n> — p. ${page}${by}`;
    return comment ? `${block}\n\n${comment}` : block;
  }
  if (comment) {
    return `${quoteLines(comment)}\n>\n> — ${kindLabel}, p. ${page}${by}`;
  }
  return `> *(${kindLabel} · p. ${page}${by})*`;
}

function renderListItem(item: JSONContent, prefix: string, indent: string): string {
  const blocks = item.content ?? [];
  if (!blocks.length) return `${indent}${prefix}`;
  const contIndent = `${indent}${" ".repeat(prefix.length)}`;
  const parts: string[] = [];
  blocks.forEach((child, idx) => {
    if (child.type === "bulletList" || child.type === "orderedList") {
      parts.push(renderList(child, contIndent));
      return;
    }
    const rendered = renderBlock(child, "");
    if (!rendered) return;
    const lines = rendered.split("\n");
    if (idx === 0) {
      parts.push(lines.map((l, i) => (i === 0 ? `${indent}${prefix}${l}` : `${contIndent}${l}`)).join("\n"));
    } else {
      parts.push(lines.map((l) => (l ? `${contIndent}${l}` : "")).join("\n"));
    }
  });
  return parts.join("\n");
}

function renderList(list: JSONContent, indent: string): string {
  const items = list.content ?? [];
  const ordered = list.type === "orderedList";
  const start = ordered && typeof list.attrs?.start === "number" ? list.attrs.start : 1;
  return items
    .map((item, i) => renderListItem(item, ordered ? `${start + i}. ` : "- ", indent))
    .join("\n");
}

function renderBlock(node: JSONContent, indent = ""): string {
  switch (node.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level) || 1));
      const text = renderInline(node.content).trim();
      return text ? `${"#".repeat(level)} ${text}` : "";
    }
    case "paragraph": {
      return renderInline(node.content);
    }
    case "bulletList":
    case "orderedList":
      return renderList(node, indent);
    case "blockquote": {
      const inner = (node.content ?? []).map((c) => renderBlock(c)).filter(Boolean).join("\n\n");
      return inner ? quoteLines(inner) : "";
    }
    case "codeBlock": {
      const lang = typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
      const code = (node.content ?? []).map((c) => c.text ?? "").join("");
      const runs = code.match(/`+/g);
      const fenceLen = Math.max(3, (runs ? Math.max(...runs.map((r) => r.length)) : 0) + 1);
      const fence = "`".repeat(fenceLen);
      return `${fence}${lang}\n${code}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "annotationQuote":
      return renderAnnotationQuote(node);
    default:
      return (node.content ?? []).map((c) => renderBlock(c)).filter(Boolean).join("\n\n");
  }
}

/** True when a Tiptap document has no visible text, quotes or dividers. */
export function isNoteEmpty(doc: JSONContent | null | undefined): boolean {
  if (!doc) return true;
  if (doc.type === "text") return !(doc.text ?? "").trim();
  if (doc.type === "annotationQuote" || doc.type === "horizontalRule") return false;
  return (doc.content ?? []).every((child) => isNoteEmpty(child));
}

/** Convert a Tiptap JSON document into clean GitHub-Flavoured Markdown. */
export function tiptapToMarkdown(doc: JSONContent | null | undefined, opts: { title?: string } = {}): string {
  if (!doc || isNoteEmpty(doc)) return "";
  const blocks = (doc.content ?? []).map((n) => renderBlock(n)).filter((b) => b.length > 0);
  const body = blocks.join("\n\n").trim();
  if (!body) return "";
  const title = opts.title?.trim();
  return title ? `# ${title} — Notes\n\n${body}\n` : `${body}\n`;
}

/** Count words in plain text (for the notebook footer). */
export function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

/** Turn a document title into a safe `.md` download filename. */
export function noteFilename(title: string): string {
  const cleaned = title
    .replace(/\.pdf$/i, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 60);
  return `${cleaned || "paper"}-notes.md`;
}
