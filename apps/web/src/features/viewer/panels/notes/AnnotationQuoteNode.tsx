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
      className={cn(
        "pp-note-quote tw:group tw:relative tw:my-2.5 tw:flex tw:overflow-hidden tw:rounded-lg tw:border tw:border-border tw:bg-muted/40 tw:transition-colors tw:hover:border-foreground/20",
        selected && "tw:border-primary tw:ring-2 tw:ring-primary/35",
      )}
      contentEditable={false}
    >
      <div aria-hidden className="tw:w-1 tw:shrink-0" style={{ background: attrs.color || "var(--primary)" }} />

      <div className="tw:flex tw:min-w-0 tw:flex-1 tw:flex-col tw:gap-1 tw:px-2.5 tw:py-2">
        <div className="tw:flex tw:items-center tw:gap-1.5 tw:text-[11px] tw:text-muted-foreground">
          <span
            data-drag-handle
            title="Drag to reorder"
            aria-hidden
            className="tw:-ml-1 tw:flex tw:cursor-grab tw:items-center tw:text-muted-foreground/60 tw:hover:text-foreground tw:active:cursor-grabbing"
          >
            <GripVertical className="tw:size-3.5" />
          </span>
          <Icon className="tw:size-3 tw:shrink-0" aria-hidden />
          <span className="tw:truncate tw:font-medium tw:text-foreground/80">{label}</span>
          {author && <span className="tw:truncate">· {author}</span>}
          <button
            type="button"
            aria-label={`Jump to page ${page}`}
            title={`Jump to page ${page}`}
            className="pp-compact tw:ml-auto tw:inline-flex tw:h-5 tw:shrink-0 tw:items-center tw:gap-0.5 tw:rounded tw:bg-background tw:px-1.5 tw:text-[11px] tw:font-medium tw:text-primary tw:ring-1 tw:ring-border tw:transition-colors tw:hover:bg-primary/10"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              jump();
            }}
          >
            <span>p. {page}</span>
            <ArrowUpRight className="tw:size-3" aria-hidden />
          </button>
          <button
            type="button"
            aria-label="Remove quote"
            title="Remove quote"
            className={cn(
              "pp-compact-icon tw:flex tw:size-5 tw:shrink-0 tw:items-center tw:justify-center tw:rounded tw:text-muted-foreground tw:transition-opacity tw:hover:bg-destructive/15 tw:hover:text-destructive",
              selected ? "tw:opacity-100" : "tw:opacity-100 tw:md:opacity-0 tw:md:group-hover:opacity-100 tw:md:group-focus-within:opacity-100",
            )}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              deleteNode();
            }}
          >
            <X className="tw:size-3" />
          </button>
        </div>

        <button
          type="button"
          className="pp-compact tw:flex tw:w-full tw:flex-col tw:gap-1 tw:p-0 tw:text-left"
          onClick={(e) => {
            e.preventDefault();
            jump();
          }}
        >
          {quote && (
            <p className="tw:text-[13px] tw:leading-snug tw:text-foreground/95 tw:whitespace-pre-wrap tw:break-words">
              “{quote}”
            </p>
          )}
          {comment && (
            <p
              className={cn(
                "tw:text-xs tw:leading-snug tw:whitespace-pre-wrap tw:break-words",
                quote ? "tw:text-muted-foreground" : "tw:text-[13px] tw:text-foreground/95",
              )}
            >
              {comment}
            </p>
          )}
          {!quote && !comment && (
            <p className="tw:text-xs tw:italic tw:text-muted-foreground">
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
