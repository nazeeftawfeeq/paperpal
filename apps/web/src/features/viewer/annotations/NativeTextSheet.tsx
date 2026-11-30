/**
 * Lightweight bottom sheet presenting the captured selection (or full current page) as real
 * OS-selectable HTML text so mobile readers can invoke Samsung One UI / iOS native Copy,
 * Translate, Look Up, Speak, or Samsung AI with zero canvas DOM overhead
 * (specs/touch-selection.md §3.3, Phase 3).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Copy, Loader2, Share2, TextSelect, X } from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../../components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "../../../components/ui/sheet";
import { cn } from "../../../lib/utils";
import { handleRadioGroupKeyDown } from "../shell/a11y";
import { buildNativeTextPreview, formatNativeTextTruncationNotice } from "./nativeText";
import { useSelectionActions, type CapturedSelection } from "./useSelectionActions";

export interface NativeTextSession {
  id: number;
  selection: CapturedSelection;
}

export interface NativeTextSheetProps {
  session: NativeTextSession | null;
  onClose: () => void;
}

type SourceMode = "selection" | "page";

export function NativeTextSheet({ session, onClose }: NativeTextSheetProps) {
  const { readPageText, canShare } = useSelectionActions();
  const [mode, setMode] = useState<SourceMode>("selection");
  const [pageText, setPageText] = useState<string | null>(null);
  const [loadingPage, setLoadingPage] = useState(false);
  const textBoxRef = useRef<HTMLDivElement>(null);

  const sessionId = session?.id ?? null;
  const pageIndex = session?.selection.pageIndex ?? 0;
  const pageNumber = session?.selection.pageNumber ?? 1;
  const selectionText = session?.selection.text ?? "";

  // Reset to Selection view each time a new sheet session opens.
  useEffect(() => {
    if (sessionId === null) return;
    setMode("selection");
    setPageText(null);
    setLoadingPage(false);
  }, [sessionId]);

  // Lazily read the full current page when the user toggles to "Page N" without mutating PDF selection.
  useEffect(() => {
    if (!session || mode !== "page" || pageText !== null) return;
    let alive = true;
    setLoadingPage(true);
    readPageText(pageIndex)
      .then((text) => {
        if (!alive) return;
        setPageText(text);
        setLoadingPage(false);
      })
      .catch(() => {
        if (!alive) return;
        setPageText("");
        setLoadingPage(false);
      });
    return () => {
      alive = false;
    };
  }, [session, mode, pageIndex, pageText, readPageText]);

  const activeText = mode === "selection" ? selectionText : (pageText ?? "");
  const preview = useMemo(() => buildNativeTextPreview(activeText), [activeText]);
  const isBusy = mode === "page" && loadingPage;
  const hasText = !isBusy && preview.fullText.length > 0;

  const handleSelectAll = () => {
    const el = textBoxRef.current;
    if (!el || !hasText) return;
    const sel = window.getSelection();
    if (!sel) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    sel.removeAllRanges();
    sel.addRange(range);
  };

  const handleCopy = async () => {
    if (!hasText) return;
    try {
      await navigator.clipboard.writeText(preview.fullText);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy text");
    }
  };

  const handleShare = async () => {
    if (!canShare || !hasText) return;
    try {
      await navigator.share({ text: preview.fullText });
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      toast.error("Couldn't share text");
    }
  };

  return (
    <Sheet
      open={!!session}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        side="bottom"
        showCloseButton={false}
        data-testid="native-text-sheet"
        className="mx-auto flex max-h-[72dvh] w-full max-w-2xl flex-col gap-0 p-0"
        onCopy={(e) => e.stopPropagation()}
      >
        {/* Subtle grab handle */}
        <div className="flex justify-center pt-2.5 pb-1" aria-hidden>
          <span className="h-1 w-10 rounded-full bg-muted-foreground/30" />
        </div>

        {/* Header: title + compact Selection / Page N segmented toggle + close */}
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
          <SheetTitle className="shrink-0 text-base font-semibold">Text view</SheetTitle>
          <div
            role="radiogroup"
            aria-label="Text source"
            onKeyDown={handleRadioGroupKeyDown}
            className="flex items-center gap-0.5 rounded-full bg-muted p-0.5"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "selection"}
              onClick={() => setMode("selection")}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                mode === "selection"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Selection
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "page"}
              onClick={() => setMode("page")}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                mode === "page"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Page {pageNumber}
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close text view"
            className="pp-sheet-btn size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
            onClick={onClose}
          >
            <X className="size-4" />
          </Button>
        </div>

        {/* Quiet 1-line helper hint */}
        <SheetDescription className="px-4 pt-3 pb-2 text-xs leading-snug text-muted-foreground">
          Long-press or double-tap any word for your device’s Translate, Look Up, or Copy menu.
        </SheetDescription>

        {/* Scrollable editorial reading box */}
        <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 pb-3">
          {preview.truncated && !isBusy && (
            <div
              role="status"
              data-testid="native-text-truncated-banner"
              className="rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs text-muted-foreground"
            >
              {formatNativeTextTruncationNotice()}
            </div>
          )}

          {isBusy ? (
            <div className="flex min-h-[140px] flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>Reading page {pageNumber}…</span>
            </div>
          ) : hasText ? (
            <div
              ref={textBoxRef}
              data-testid="native-text-content"
              className="min-h-[140px] flex-1 overflow-y-auto rounded-xl border border-border bg-card p-4 text-[16px] leading-relaxed whitespace-pre-wrap break-words text-card-foreground select-text"
              style={{ WebkitUserSelect: "text", WebkitTouchCallout: "default" }}
            >
              {preview.displayText}
            </div>
          ) : (
            <div className="flex min-h-[140px] flex-1 items-center justify-center rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
              No selectable text on this page.
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex items-center gap-2 border-t border-border px-4 py-3">
          <Button
            type="button"
            variant="outline"
            className="pp-sel-btn min-h-11 flex-1"
            disabled={!hasText}
            onClick={handleSelectAll}
          >
            <TextSelect className="size-4" />
            Select all
          </Button>
          <Button
            type="button"
            variant="default"
            className="pp-sel-btn min-h-11 flex-1"
            disabled={!hasText}
            onClick={() => void handleCopy()}
          >
            <Copy className="size-4" />
            Copy
          </Button>
          {canShare && (
            <Button
              type="button"
              variant="outline"
              className="pp-sel-btn min-h-11 flex-1"
              disabled={!hasText}
              onClick={() => void handleShare()}
            >
              <Share2 className="size-4" />
              Share
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
