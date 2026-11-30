/**
 * The floating bar over selected text: highlight in a colour (each colour shows its meaning),
 * underline, strike through or squiggle in the colour used last, highlight with a comment, add
 * as a quote to the notebook, AI actions (Ask, Explain, Define using `technical_terms`,
 * Summarise this page) and copy. Mounted in the Stage overlay through EmbedPDF's <SelectionMenu>,
 * which places it and hides it mid-drag. Viewers get Add to notebook, AI actions, and Copy.
 */
import { useState } from "react";
import { BookOpen, ChevronDown, Copy, FileText, HelpCircle, MessageSquarePlus, NotebookPen, Sparkles } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { ANNOTATION_COLORS } from "./palette";
import { MARKUP_STYLES } from "./controls";
import { useColorMeanings } from "./ColorMeanings";
import { useSelectionActions } from "./useSelectionActions";

const MENU_ITEM_CLS =
  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

export function SelectionToolbar() {
  const { describe } = useColorMeanings();
  const {
    mark,
    quoteToNotebook,
    handleAsk,
    handleExplain,
    handleDefine,
    handleSummarisePage,
    captureSelection,
    copy,
    defineLabel,
    pageLabel,
    currentColor,
    editable,
  } = useSelectionActions();
  const [menuOpen, setMenuOpen] = useState(false);

  const runAndClose = (action: () => Promise<void>) => {
    setMenuOpen(false);
    void action();
  };

  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      className="flex max-w-[calc(100vw-1rem)] flex-wrap items-center justify-center gap-0.5 rounded-2xl border border-border bg-popover p-1 text-popover-foreground shadow-lg md:flex-nowrap md:rounded-full"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {editable && (
        <>
          <div className="flex items-center" role="group" aria-label="Highlight in a colour">
            {ANNOTATION_COLORS.map((c) => (
              <Tip key={c.value} label={`Highlight: ${describe(c.value)}`}>
                <button
                  type="button"
                  aria-label={`Highlight ${c.name.toLowerCase()}`}
                  className="size-7 rounded-full p-1 hover:bg-accent"
                  onClick={() => void mark("highlight", c.value)}
                >
                  <span
                    className="block size-full rounded-full ring-1 ring-black/10"
                    style={{ background: c.value, boxShadow: c.value === currentColor ? "0 0 0 2px var(--popover), 0 0 0 3.5px var(--ring)" : undefined }}
                  />
                </button>
              </Tip>
            ))}
          </div>
          <Separator orientation="vertical" className="mx-0.5 h-5" />
          {MARKUP_STYLES.filter((m) => m.kind !== "highlight").map(({ kind, label, Icon }) => (
            <Tip key={kind} label={`${label} (${describe(currentColor).toLowerCase() || "current colour"})`}>
              <Button variant="ghost" size="icon-sm" className="relative rounded-full" aria-label={label} onClick={() => void mark(kind)}>
                <Icon />
                <span
                  aria-hidden
                  className="pointer-events-none absolute bottom-[3px] left-1/2 h-[3px] w-3 -translate-x-1/2 rounded-full"
                  style={{ background: currentColor }}
                />
              </Button>
            </Tip>
          ))}
          <Tip label="Highlight and comment">
            <Button variant="ghost" size="icon-sm" className="rounded-full" aria-label="Highlight and comment" onClick={() => void mark("highlight", currentColor, true)}>
              <MessageSquarePlus />
            </Button>
          </Tip>
          <Separator orientation="vertical" className="mx-0.5 h-5" />
        </>
      )}
      <Tip label="Add to notebook as quote">
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Add to notebook"
          onClick={() => void quoteToNotebook()}
        >
          <NotebookPen />
        </Button>
      </Tip>
      <div className="flex items-center" role="group" aria-label="AI actions">
        <Tip label="Ask PaperPal about this">
          <Button
            variant="ghost"
            size="sm"
            className="rounded-l-full rounded-r-none pr-1.5"
            onClick={() => runAndClose(handleAsk)}
          >
            <Sparkles /> Ask
          </Button>
        </Tip>
        <Popover
          open={menuOpen}
          onOpenChange={(open) => {
            setMenuOpen(open);
            if (open) void captureSelection();
          }}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pp-bar-zoom w-8 rounded-l-none rounded-r-full px-0 md:w-6"
              aria-label="More AI actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="Explain, Define, Summarise page"
            >
              <ChevronDown className="size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            role="menu"
            aria-label="More AI actions"
            align="center"
            sideOffset={6}
            className="w-56 rounded-xl p-1.5 shadow-xl"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAndClose(handleExplain)}>
              <HelpCircle /> Explain
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAndClose(handleDefine)}>
              <BookOpen /> <span className="truncate">{defineLabel}</span>
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAndClose(handleSummarisePage)}>
              <FileText /> {pageLabel}
            </button>
            <Separator className="my-1" />
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => runAndClose(handleAsk)}>
              <Sparkles /> Ask a question…
            </button>
          </PopoverContent>
        </Popover>
      </div>
      <Tip label="Copy">
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full"
          aria-label="Copy"
          onClick={() => void copy()}
        >
          <Copy />
        </Button>
      </Tip>
    </div>
  );
}
