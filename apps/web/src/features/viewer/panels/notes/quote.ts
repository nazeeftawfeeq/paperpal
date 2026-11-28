/**
 * Data model and drag-and-drop helpers for annotation quote blocks inside the notebook
 * (specs/viewer.md Phase 5). Pure helpers so they are easy to unit-test and share across
 * AnnotationCard, AnnotationPopover, PanelSwitcher and NotesPanel.
 */
import type { DragEvent as ReactDragEvent } from "react";

import { authorName, boundsOf, isTextMarkup, type AnnotationKind, type AnnotationRow } from "../../annotations/sync";
import { KIND_LABEL } from "../annotations/model";

export const ANNOTATION_DRAG_MIME = "application/x-paperpal-annotation";

export interface AnnotationQuoteRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type NoteQuoteKind = AnnotationKind | "quote";

export interface AnnotationQuoteAttrs {
  annotationId: string;
  pageIndex: number;
  rect: AnnotationQuoteRect | null;
  kind: NoteQuoteKind;
  color: string;
  quote: string;
  comment: string;
  author: string;
}

const VALID_KINDS = new Set<string>([
  "quote",
  "highlight",
  "underline",
  "strikeout",
  "squiggly",
  "area",
  "ink",
  "ink_highlight",
  "note",
  "freetext",
]);

/** Convert a synced annotation row into the attributes stored on an `annotationQuote` node. */
export function annotationToQuoteAttrs(row: AnnotationRow): AnnotationQuoteAttrs {
  const b = boundsOf(row);
  const hasRect = b.width > 0 || b.height > 0;
  return {
    annotationId: row.client_id,
    pageIndex: row.page_index,
    rect: hasRect ? { x: b.x, y: b.y, width: b.width, height: b.height } : null,
    kind: row.kind,
    color: row.color,
    quote: isTextMarkup(row.kind) ? row.text.trim() : "",
    comment: row.comment.trim(),
    author: authorName(row.user),
  };
}

/** Tiptap JSON representation of an `annotationQuote` block node. */
export function annotationQuoteNodeJSON(attrs: AnnotationQuoteAttrs) {
  return {
    type: "annotationQuote" as const,
    attrs,
  };
}

/** Validate and parse a drag-and-drop payload back into `AnnotationQuoteAttrs`. */
export function parseDragAnnotation(raw: string): AnnotationQuoteAttrs | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.annotationId !== "string" || !parsed.annotationId) return null;
    if (typeof parsed.pageIndex !== "number" || !Number.isInteger(parsed.pageIndex) || parsed.pageIndex < 0) return null;
    if (typeof parsed.kind !== "string" || !VALID_KINDS.has(parsed.kind)) return null;
    if (typeof parsed.color !== "string" || (parsed.color !== "" && !/^#[0-9A-Fa-f]{6}$/.test(parsed.color))) return null;

    let rect: AnnotationQuoteRect | null = null;
    if (parsed.rect && typeof parsed.rect === "object") {
      const r = parsed.rect as Record<string, unknown>;
      if (
        typeof r.x === "number" &&
        typeof r.y === "number" &&
        typeof r.width === "number" &&
        typeof r.height === "number" &&
        Number.isFinite(r.x) &&
        Number.isFinite(r.y) &&
        Number.isFinite(r.width) &&
        Number.isFinite(r.height)
      ) {
        rect = { x: r.x, y: r.y, width: r.width, height: r.height };
      }
    }

    return {
      annotationId: parsed.annotationId,
      pageIndex: parsed.pageIndex,
      rect,
      kind: parsed.kind as NoteQuoteKind,
      color: parsed.color,
      quote: typeof parsed.quote === "string" ? parsed.quote : "",
      comment: typeof parsed.comment === "string" ? parsed.comment : "",
      author: typeof parsed.author === "string" ? parsed.author : "",
    };
  } catch {
    return null;
  }
}

/** Whether a DragEvent carries a PaperPal annotation payload. */
export function hasDraggedAnnotation(dt: DataTransfer | null | undefined): boolean {
  if (!dt) return false;
  return Array.from(dt.types).includes(ANNOTATION_DRAG_MIME);
}

/** Populate a DragEvent's DataTransfer with a PaperPal annotation and plain-text fallback. */
export function startAnnotationDrag(e: DragEvent | ReactDragEvent, row: AnnotationRow): void {
  const dt = e.dataTransfer;
  if (!dt) return;
  const attrs = annotationToQuoteAttrs(row);
  dt.setData(ANNOTATION_DRAG_MIME, JSON.stringify(attrs));
  const page = row.page_index + 1;
  const fallback = attrs.quote
    ? `> ${attrs.quote} (p. ${page})`
    : attrs.comment
      ? `${attrs.comment} (p. ${page})`
      : `${KIND_LABEL[row.kind]} (p. ${page})`;
  dt.setData("text/plain", fallback);
  dt.effectAllowed = "copy";
}
