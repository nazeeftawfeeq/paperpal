/**
 * Clean bottom-docked (phone) or floating-pill (touch tablet) contextual bar for active text
 * selection on touch devices (specs/touch-selection.md Phase 2).
 *
 * Keeps <Stage> completely free of reflow and stays stably anchored while dragging selection
 * handles (softly dimming via `isSelecting` instead of flashing back to BottomBar).
 */
import { useState } from "react";
import {
  AlignLeft,
  BookOpen,
  BookOpenCheck,
  Copy,
  Ellipsis,
  FileText,
  HelpCircle,
  MessageSquarePlus,
  NotebookPen,
  Share2,
  Sparkles,
  TextSelect,
  X,
} from "lucide-react";
import { useSelectionState } from "@embedpdf/react/selection";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { cn } from "../../../lib/utils";
import { ANNOTATION_COLORS } from "./palette";
import { MARKUP_STYLES } from "./controls";
import { useColorMeanings } from "./ColorMeanings";
import { useSelectionActions, type CapturedSelection } from "./useSelectionActions";

export interface TouchSelectionBarProps {
  variant: "phone" | "tablet";
  /** Phase 3 hook: opens the OS-native selectable text sheet for Copy / Translate / Look Up. */
  onOpenNativeText?: (captured: CapturedSelection) => void;
}

const MENU_ITEM_CLS =
  "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

export function TouchSelectionBar({ variant, onOpenNativeText }: TouchSelectionBarProps) {
  const { describe } = useColorMeanings();
  const isSelecting = useSelectionState((s) => s.isSelecting);
  const {
    mark,
    quoteToNotebook,
    handleAsk,
    handleExplain,
    handleDefine,
    handleSummarisePage,
    captureSelection,
    captured,
    copy,
    share,
    canShare,
    selectCurrentPage,
    selectAllPages,
    clear,
    defineLabel,
    pageLabel,
    currentColor,
    editable,
  } = useSelectionActions();

  const [askOpen, setAskOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const isPhone = variant === "phone";
  const askMenuOpen = askOpen && !isSelecting;
  const moreMenuOpen = moreOpen && !isSelecting;

  const runAsk = (action: () => Promise<void>) => {
    setAskOpen(false);
    void action();
  };

  const handleOpenNativeText = async () => {
    setMoreOpen(false);
    if (!onOpenNativeText) return;
    const sel = (await captureSelection()) ?? captured;
    if (sel) onOpenNativeText(sel);
  };

  const actionBtnCls = isPhone
    ? "pp-sel-btn flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1.5 py-1 text-[11px] font-medium leading-none text-foreground transition-colors hover:bg-accent active:bg-accent/80 [&_svg]:size-4 [&_svg]:shrink-0"
    : "pp-sel-btn flex h-10 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium text-foreground transition-colors hover:bg-accent active:bg-accent/80 [&_svg]:size-4 [&_svg]:shrink-0";

  const closeBtnCls = isPhone
    ? "pp-sel-btn flex size-11 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent/80 [&_svg]:size-4"
    : "pp-sel-btn flex size-10 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-accent hover:text-foreground active:bg-accent/80 [&_svg]:size-4";

  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      data-testid="touch-selection-bar"
      data-variant={variant}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(
        "pointer-events-auto text-popover-foreground animate-in slide-in-from-bottom-2 fade-in-0 duration-150 transition-opacity",
        isPhone
          ? "absolute inset-x-0 bottom-0 z-30 rounded-t-2xl border-t border-border bg-popover pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_oklch(0_0_0/10%)]"
          : "max-w-[min(520px,calc(100vw-2rem))] rounded-2xl border border-border bg-popover/95 shadow-xl backdrop-blur",
        isSelecting && "pointer-events-none opacity-60",
      )}
    >
      {editable && (
        <div
          className={cn(
            "flex h-11 items-center justify-center border-b border-border/60",
            isPhone ? "px-1.5 min-[360px]:px-2" : "gap-1 px-3",
          )}
        >
          <div
            className={cn("flex items-center", isPhone ? "gap-0 min-[390px]:gap-0.5 min-[420px]:gap-1" : "gap-1")}
            role="group"
            aria-label="Highlight in a colour"
          >
            {ANNOTATION_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-label={`Highlight ${c.name.toLowerCase()}`}
                title={`Highlight: ${describe(c.value)}`}
                className={cn(
                  "flex shrink-0 items-center justify-center rounded-full transition-transform hover:bg-accent active:scale-95",
                  isPhone ? "size-8 min-[360px]:size-9" : "size-9",
                )}
                onClick={() => void mark("highlight", c.value)}
              >
                <span
                  className="block size-5 rounded-full ring-1 ring-black/15"
                  style={{
                    background: c.value,
                    boxShadow: c.value === currentColor ? "0 0 0 2px var(--popover), 0 0 0 3.5px var(--ring)" : undefined,
                  }}
                />
              </button>
            ))}
          </div>
          <Separator orientation="vertical" className={cn("h-4 shrink-0", isPhone ? "mx-1 min-[360px]:mx-1.5" : "mx-1.5")} />
          <div
            className={cn("flex items-center", isPhone ? "gap-0 min-[390px]:gap-0.5 min-[420px]:gap-1" : "gap-1")}
            role="group"
            aria-label="Text markup"
          >
            {MARKUP_STYLES.filter((m) => m.kind !== "highlight").map(({ kind, label, Icon }) => (
              <Button
                key={kind}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={label}
                title={`${label} (${describe(currentColor).toLowerCase() || "current colour"})`}
                className={cn("relative shrink-0 rounded-full", isPhone ? "size-8 min-[360px]:size-9" : "size-9")}
                onClick={() => void mark(kind)}
              >
                <Icon className="size-4" />
                <span
                  aria-hidden
                  className="pointer-events-none absolute bottom-[4px] left-1/2 h-[3px] w-3 -translate-x-1/2 rounded-full"
                  style={{ background: currentColor }}
                />
              </Button>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Highlight and comment"
              title="Highlight and comment"
              className={cn("shrink-0 rounded-full", isPhone ? "size-8 min-[360px]:size-9" : "size-9")}
              onClick={() => void mark("highlight", currentColor, true)}
            >
              <MessageSquarePlus className="size-4" />
            </Button>
          </div>
        </div>
      )}

      <div
        className={cn(
          "flex items-center",
          isPhone ? "min-h-[52px] justify-around gap-0.5 px-1 py-1 min-[360px]:px-1.5" : "min-h-[48px] justify-center gap-1 px-2 py-1.5",
        )}
      >
        <button type="button" aria-label="Copy" className={actionBtnCls} onClick={() => void copy({ clearAfter: true })}>
          <Copy />
          <span>Copy</span>
        </button>

        <Popover
          open={askMenuOpen}
          onOpenChange={(open) => {
            setAskOpen(open);
            if (open) void captureSelection();
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Ask AI"
              aria-haspopup="menu"
              aria-expanded={askMenuOpen}
              className={cn(actionBtnCls, askMenuOpen && "bg-accent")}
            >
              <Sparkles />
              <span>Ask</span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="center"
            sideOffset={8}
            role="menu"
            aria-label="AI actions"
            className="w-60 rounded-xl p-1.5 shadow-xl"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAsk(handleExplain)}>
              <HelpCircle /> Explain
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAsk(handleDefine)}>
              <BookOpen /> <span className="truncate">{defineLabel}</span>
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAsk(handleSummarisePage)}>
              <FileText /> {pageLabel}
            </button>
            <Separator className="my-1" />
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAsk(handleAsk)}>
              <Sparkles /> Ask a question…
            </button>
          </PopoverContent>
        </Popover>

        <button type="button" aria-label="Add to notebook" className={actionBtnCls} onClick={() => void quoteToNotebook()}>
          <NotebookPen />
          <span>Note</span>
        </button>

        {canShare && (
          <button type="button" aria-label="Share" className={actionBtnCls} onClick={() => void share()}>
            <Share2 />
            <span>Share</span>
          </button>
        )}

        <Popover
          open={moreMenuOpen}
          onOpenChange={(open) => {
            setMoreOpen(open);
            if (open) void captureSelection();
          }}
        >
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="More selection actions"
              aria-haspopup="menu"
              aria-expanded={moreMenuOpen}
              className={cn(actionBtnCls, moreMenuOpen && "bg-accent")}
            >
              <Ellipsis />
              <span>More</span>
            </button>
          </PopoverTrigger>
          <PopoverContent
            side="top"
            align="end"
            sideOffset={8}
            role="menu"
            aria-label="More selection actions"
            className="w-64 rounded-xl p-1.5 shadow-xl"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {onOpenNativeText && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className={cn(MENU_ITEM_CLS, "items-start")}
                  onClick={() => void handleOpenNativeText()}
                >
                  <AlignLeft className="mt-0.5" />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium text-foreground">View as text</span>
                    <span className="text-xs text-muted-foreground">Use device Copy, Translate or Look Up</span>
                  </span>
                </button>
                <Separator className="my-1" />
              </>
            )}
            <button
              type="button"
              role="menuitem"
              className={MENU_ITEM_CLS}
              onClick={() => {
                setMoreOpen(false);
                selectCurrentPage();
              }}
            >
              <TextSelect /> Select this page
            </button>
            <button
              type="button"
              role="menuitem"
              className={MENU_ITEM_CLS}
              onClick={() => {
                setMoreOpen(false);
                selectAllPages();
              }}
            >
              <BookOpenCheck /> Select all pages
            </button>
          </PopoverContent>
        </Popover>

        <button type="button" aria-label="Clear selection" className={closeBtnCls} onClick={clear}>
          <X />
        </button>
      </div>
    </div>
  );
}
