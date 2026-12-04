/**
 * Custom Tiptap block node (`annotationQuote`) for an annotation added to the notebook
 * (specs/viewer.md Phase 5). Renders a colour-coded quote card that jumps back to its
 * page and position in the PDF when clicked, even if the original annotation was later removed.
 */
import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { ArrowUpRight, GripVertical, Quote, X } from "lucide-react";

import { cn } from "../../../../lib/utils";
import type { AnnotationKind } from "../../annotations/sync";
import { KIND_ICON } from "../annotations/AnnotationCard";
import { KIND_LABEL } from "../annotations/model";
import type { AnnotationQuoteAttrs, AnnotationQuoteRect } from "./quote";

export interface AnnotationQuoteOptions {
  onJump: (attrs: AnnotationQuoteAttrs) => void;
}

function parseRectAttr(raw: string | null): AnnotationQuoteRect | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Record<string, unknown>;
    if (
      r &&
      typeof r.x === "number" &&
      typeof r.y === "number" &&
      typeof r.width === "number" &&
      typeof r.height === "number"
    ) {
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }
  } catch {
    return null;
  }
  return null;
}

function AnnotationQuoteView({ node, selected, deleteNode, extension }: ReactNodeViewProps) {
  const attrs = node.attrs as AnnotationQuoteAttrs;
  const isPlainQuote = attrs.kind === "quote";
  const kind: AnnotationKind = attrs.kind in KIND_LABEL ? (attrs.kind as AnnotationKind) : "highlight";
  const Icon = isPlainQuote ? Quote : KIND_ICON[kind];
  const label = isPlainQuote ? "Quote" : KIND_LABEL[kind];
  const page = (typeof attrs.pageIndex === "number" ? attrs.pageIndex : 0) + 1;
  const quote = (attrs.quote ?? "").trim();
  const comment = (attrs.comment ?? "").trim();
  const author = (attrs.author ?? "").trim();
  const onJump = (extension.options as AnnotationQuoteOptions).onJump;

  const jump = () => onJump?.(attrs);

  return (
    <NodeViewWrapper
      as="figure"
      data-annotation-quote={attrs.annotationId}
      data-page-index={attrs.pageIndex}
      data-guide="note-quote"
      className={cn(
        "pp-note-quote group relative my-2.5 flex overflow-hidden rounded-lg border border-border bg-muted/40 transition-colors hover:border-foreground/20",
        selected && "border-primary ring-2 ring-primary/35",
      )}
      contentEditable={false}
    >
      <div aria-hidden className="w-1 shrink-0" style={{ background: attrs.color || "var(--primary)" }} />

      <div className="flex min-w-0 flex-1 flex-col gap-1 px-2.5 py-2">
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span
            data-drag-handle
            title="Drag to reorder"
            aria-hidden
            className="-ml-1 flex cursor-grab items-center text-muted-foreground/60 hover:text-foreground active:cursor-grabbing"
          >
            <GripVertical className="size-3.5" />
          </span>
          <Icon className="size-3 shrink-0" aria-hidden />
          <span className="truncate font-medium text-foreground/80">{label}</span>
          {author && <span className="truncate">· {author}</span>}
          <button
            type="button"
            aria-label={`Jump to page ${page}`}
            title={`Jump to page ${page}`}
            className="ml-auto inline-flex h-5 shrink-0 items-center gap-0.5 rounded bg-background px-1.5 text-[11px] font-medium text-primary ring-1 ring-border transition-colors hover:bg-primary/10"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              jump();
            }}
          >
            <span>p. {page}</span>
            <ArrowUpRight className="size-3" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Remove quote"
            title="Remove quote"
            className={cn(
              " flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-opacity hover:bg-destructive/15 hover:text-destructive",
              selected ? "opacity-100" : "opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100",
            )}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              deleteNode();
            }}
          >
            <X className="size-3" />
          </button>
        </div>

        <button
          type="button"
          className="flex w-full flex-col gap-1 p-0 text-left"
          onClick={(e) => {
            e.preventDefault();
            jump();
          }}
        >
          {quote && (
            <p className="text-[13px] leading-snug text-foreground/95 whitespace-pre-wrap break-words">
              “{quote}”
            </p>
          )}
          {comment && (
            <p
              className={cn(
                "text-xs leading-snug whitespace-pre-wrap break-words",
                quote ? "text-muted-foreground" : "text-[13px] text-foreground/95",
              )}
            >
              {comment}
            </p>
          )}
          {!quote && !comment && (
            <p className="text-xs italic text-muted-foreground">
              {label} on page {page}
            </p>
          )}
        </button>
      </div>
    </NodeViewWrapper>
  );
}

export const AnnotationQuote = Node.create<AnnotationQuoteOptions>({
  name: "annotationQuote",
  group: "block",
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return {
      onJump: () => undefined,
    };
  },

  addAttributes() {
    return {
      annotationId: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-annotation-id") ?? "",
        renderHTML: (attrs) => ({ "data-annotation-id": attrs.annotationId }),
      },
      pageIndex: {
        default: 0,
        parseHTML: (el) => {
          const n = Number(el.getAttribute("data-page-index"));
          return Number.isInteger(n) && n >= 0 ? n : 0;
        },
        renderHTML: (attrs) => ({ "data-page-index": String(attrs.pageIndex ?? 0) }),
      },
      rect: {
        default: null,
        parseHTML: (el) => parseRectAttr(el.getAttribute("data-rect")),
        renderHTML: (attrs) => (attrs.rect ? { "data-rect": JSON.stringify(attrs.rect) } : {}),
      },
      kind: {
        default: "highlight",
        parseHTML: (el) => el.getAttribute("data-kind") ?? "highlight",
        renderHTML: (attrs) => ({ "data-kind": attrs.kind }),
      },
      color: {
        default: "#FFD54F",
        parseHTML: (el) => el.getAttribute("data-color") ?? "#FFD54F",
        renderHTML: (attrs) => ({ "data-color": attrs.color }),
      },
      quote: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-quote") ?? "",
        renderHTML: (attrs) => ({ "data-quote": attrs.quote }),
      },
      comment: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-comment") ?? "",
        renderHTML: (attrs) => ({ "data-comment": attrs.comment }),
      },
      author: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-author") ?? "",
        renderHTML: (attrs) => ({ "data-author": attrs.author }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-annotation-quote]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-annotation-quote": "" }, HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AnnotationQuoteView);
  },
});
