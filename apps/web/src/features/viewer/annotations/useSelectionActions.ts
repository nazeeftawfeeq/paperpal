/**
 * Shared text-selection actions used by both the desktop floating SelectionToolbar and the
 * touch-docked TouchSelectionBar (specs/touch-selection.md Phase 2).
 */
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useInteractionState } from "@embedpdf/react/interaction";
import { usePageList } from "@embedpdf/react/runtime";
import { useSelection, useSelectionState } from "@embedpdf/react/selection";
import { useStage } from "@embedpdf/react/stage";

import { useViewer } from "../store";
import { canAnnotate, type TextMarkupKind } from "./sync";
import { ANNOTATION_COLORS } from "./palette";
import {
  buildDefineAction,
  buildExplainAction,
  buildSummarisePageAction,
  clipQuote,
  matchTechnicalTerms,
} from "../panels/ai/actions";

const MARKUP_TOOLS: TextMarkupKind[] = ["highlight", "underline", "strikeout", "squiggly"];
const TEXT_MARKUP_TOOL_IDS = new Set<string>(MARKUP_TOOLS);

/** True while touch selection chrome should be displayed (selection active, touch modality, not dragging a markup tool). */
export function useTouchSelectionActive(useTouchSelection: boolean): boolean {
  const hasSelection = useSelectionState((s) => s.hasSelection);
  const activeToolId = useInteractionState((s) => s.activeToolId);
  return useTouchSelection && hasSelection && !(activeToolId && TEXT_MARKUP_TOOL_IDS.has(activeToolId));
}

export interface CapturedSelection {
  text: string;
  pageIndex: number;
  pageNumber: number;
}

export function useSelectionActions() {
  const { doc, role, askAI, runAIAction, addQuoteToNotebook, requestFocusComment } = useViewer();
  const annotation = useAnnotation();
  const selection = useSelection();
  const pages = usePageList();
  const stage = useStage();
  const currentColor = ((useAnnotationDefaults("highlight") as { color?: string }).color ?? ANNOTATION_COLORS[0].value).toUpperCase();
  const editable = canAnnotate(role);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  const [captured, setCaptured] = useState<CapturedSelection | null>(null);
  const capturedRef = useRef<CapturedSelection | null>(null);

  const selectionPageIndex = () => {
    const snapshot = selection.getSnapshot();
    const anchor = selection.getAnchor();
    const targetPageRef = snapshot.pages[0]?.page ?? anchor?.page;
    const foundIndex = targetPageRef ? pages.findIndex((p) => p.ref.objectNumber === targetPageRef.objectNumber) : -1;
    return foundIndex >= 0 ? foundIndex : stage.getCurrentPageIndex();
  };

  const captureSelection = async (): Promise<CapturedSelection | null> => {
    const pageIndex = selectionPageIndex();
    const text = (await selection.readText()).trim();
    const result = text ? { text, pageIndex, pageNumber: pageIndex + 1 } : null;
    if (result) {
      capturedRef.current = result;
      setCaptured(result);
    }
    return result;
  };

  const resolveSelection = async (): Promise<CapturedSelection | null> => {
    const fresh = await captureSelection();
    return fresh ?? capturedRef.current;
  };

  /** Mark the selected text in `color` (the colour every markup and the highlighter use next). */
  const mark = async (kind: TextMarkupKind, color = currentColor, select = false) => {
    for (const tool of [...MARKUP_TOOLS, "ink-highlight"]) annotation.tools.updateDefaults(tool, { color });
    const { annotations } = await annotation.createFromSelection(kind);
    if (select && annotations[0]) {
      if (annotations[0].nm) requestFocusComment(annotations[0].nm);
      annotation.selection.select([annotations[0].ref]);
    }
  };

  /** Add the selected passage directly to the notebook as a linked quote block (works for any role). */
  const quoteToNotebook = async () => {
    const snapshot = selection.getSnapshot();
    const anchor = selection.getAnchor();
    const text = (await selection.readText()).trim();
    if (!text) return;

    const firstPageEntry = snapshot.pages[0];
    const pageIndex = selectionPageIndex();

    let rect = anchor?.bounds
      ? { x: anchor.bounds.x, y: anchor.bounds.y, width: anchor.bounds.width, height: anchor.bounds.height }
      : null;
    if (firstPageEntry?.segments.length) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const seg of firstPageEntry.segments) {
        const r = seg.rect;
        x0 = Math.min(x0, r.x);
        y0 = Math.min(y0, r.y);
        x1 = Math.max(x1, r.x + r.width);
        y1 = Math.max(y1, r.y + r.height);
      }
      if (Number.isFinite(x0)) {
        rect = { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0) };
      }
    }

    addQuoteToNotebook({
      annotationId: "",
      pageIndex,
      rect,
      kind: "quote",
      color: "",
      quote: text,
      comment: "",
      author: "",
    });
    selection.clear();
  };

  const handleAsk = async () => {
    const sel = await resolveSelection();
    if (sel?.text) askAI(clipQuote(sel.text), sel.pageNumber);
    selection.clear();
  };

  const handleExplain = async () => {
    const sel = await resolveSelection();
    if (sel?.text) runAIAction({ ...buildExplainAction(sel.text), quotePage: sel.pageNumber });
    selection.clear();
  };

  const handleDefine = async () => {
    const sel = await resolveSelection();
    if (sel?.text) {
      const { query, quote } = buildDefineAction(sel.text, doc.key_terms);
      runAIAction({ query, quote, quotePage: sel.pageNumber });
    }
    selection.clear();
  };

  const handleSummarisePage = async () => {
    const sel = await resolveSelection();
    const pageNumber = sel?.pageNumber ?? stage.getCurrentPageIndex() + 1;
    runAIAction(buildSummarisePageAction(pageNumber, sel?.text));
    selection.clear();
  };

  const copy = async (options?: { clearAfter?: boolean }) => {
    const text = (await selection.readText()) || capturedRef.current?.text || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied");
      if (options?.clearAfter) selection.clear();
    } catch {
      toast.error("Couldn't copy text");
    }
  };

  const share = async () => {
    if (!canShare) return;
    const text = (await selection.readText()).trim() || capturedRef.current?.text || "";
    if (!text) return;
    try {
      await navigator.share({ text });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      toast.error("Couldn't share text");
    }
  };

  const selectCurrentPage = () => {
    const idx = selectionPageIndex();
    if (idx >= 0 && idx < pages.length) selection.selectPage(idx);
  };

  const selectAllPages = () => {
    selection.selectAll();
  };

  /** Read the full text of a page without mutating the active PDF selection. */
  const readPageText = useCallback(
    async (pageIndex: number): Promise<string> => {
      const page = pages[pageIndex];
      if (!page) return "";
      return (
        await selection.readTextInRange({
          start: { page: page.ref, index: 0 },
          end: { page: page.ref, index: Number.MAX_SAFE_INTEGER },
        })
      ).trim();
    },
    [pages, selection],
  );

  const clear = () => {
    selection.clear();
  };

  const matchedTerms = captured ? matchTechnicalTerms(captured.text, doc.key_terms) : [];
  const defineLabel = matchedTerms.length === 1 ? `Define “${matchedTerms[0]}”` : "Define";
  const pageIndex = captured ? captured.pageIndex : selectionPageIndex();
  const pageNumber = pageIndex + 1;
  const pageLabel = captured ? `Summarise page ${captured.pageNumber}` : "Summarise this page";

  return {
    mark,
    quoteToNotebook,
    handleAsk,
    handleExplain,
    handleDefine,
    handleSummarisePage,
    captureSelection,
    copy,
    share,
    canShare,
    selectCurrentPage,
    selectAllPages,
    readPageText,
    clear,
    captured,
    matchedTerms,
    defineLabel,
    pageLabel,
    pageIndex,
    pageNumber,
    currentColor,
    editable,
  };
}
