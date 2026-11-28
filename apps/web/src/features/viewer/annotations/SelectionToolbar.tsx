/**
 * The floating bar over selected text: highlight in a colour (each colour shows its meaning),
 * underline, strike through or squiggle in the colour used last, highlight with a comment, add
 * as a quote to the notebook, AI actions (Ask, Explain, Define using `technical_terms`,
 * Summarise this page) and copy. Mounted in the Stage overlay through EmbedPDF's <SelectionMenu>,
 * which places it and hides it mid-drag. Viewers get Add to notebook, AI actions, and Copy.
 */
import { useRef, useState } from "react";
import { BookOpen, ChevronDown, Copy, FileText, HelpCircle, MessageSquarePlus, NotebookPen, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";
import { usePageList } from "@embedpdf/react/runtime";
import { useSelection } from "@embedpdf/react/selection";
import { useStage } from "@embedpdf/react/stage";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { useViewer } from "../store";
import { canAnnotate, type TextMarkupKind } from "./sync";
import { ANNOTATION_COLORS } from "./palette";
import { MARKUP_STYLES } from "./controls";
import { useColorMeanings } from "./ColorMeanings";
import {
  buildDefineAction,
  buildExplainAction,
  buildSummarisePageAction,
  clipQuote,
  matchTechnicalTerms,
} from "../panels/ai/actions";

const MARKUP_TOOLS: TextMarkupKind[] = ["highlight", "underline", "strikeout", "squiggly"];

interface CapturedSelection {
  text: string;
  pageNumber: number;
}

const MENU_ITEM_CLS =
  "tw:flex tw:w-full tw:items-center tw:gap-2.5 tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:text-sm tw:outline-none tw:transition-colors tw:hover:bg-accent tw:hover:text-accent-foreground tw:focus-visible:bg-accent tw:focus-visible:text-accent-foreground tw:[&_svg]:size-4 tw:[&_svg]:shrink-0 tw:[&_svg]:text-muted-foreground";

export function SelectionToolbar() {
  const { doc, role, askAI, runAIAction, addQuoteToNotebook, requestFocusComment } = useViewer();
  const annotation = useAnnotation();
  const selection = useSelection();
  const pages = usePageList();
  const stage = useStage();
  const { describe } = useColorMeanings();
  const current = ((useAnnotationDefaults("highlight") as { color?: string }).color ?? ANNOTATION_COLORS[0].value).toUpperCase();
  const editable = canAnnotate(role);
  const [menuOpen, setMenuOpen] = useState(false);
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
    const result = text ? { text, pageNumber: pageIndex + 1 } : null;
    if (result) {
      capturedRef.current = result;
      setCaptured(result);
    }
    return result;
  };

  /** Mark the selected text in `color` (the colour every markup and the highlighter use next). */
  const mark = async (kind: TextMarkupKind, color = current, select = false) => {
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

  const resolveSelection = async (): Promise<CapturedSelection | null> => {
    const fresh = await captureSelection();
    return fresh ?? capturedRef.current;
  };

  const handleAsk = async () => {
    setMenuOpen(false);
    const sel = await resolveSelection();
    if (sel?.text) askAI(clipQuote(sel.text), sel.pageNumber);
    selection.clear();
  };

  const handleExplain = async () => {
    setMenuOpen(false);
    const sel = await resolveSelection();
    if (sel?.text) runAIAction({ ...buildExplainAction(sel.text), quotePage: sel.pageNumber });
    selection.clear();
  };

  const handleDefine = async () => {
    setMenuOpen(false);
    const sel = await resolveSelection();
    if (sel?.text) {
      const { query, quote } = buildDefineAction(sel.text, doc.key_terms);
      runAIAction({ query, quote, quotePage: sel.pageNumber });
    }
    selection.clear();
  };

  const handleSummarisePage = async () => {
    setMenuOpen(false);
    const sel = await resolveSelection();
    const pageNumber = sel?.pageNumber ?? stage.getCurrentPageIndex() + 1;
    runAIAction(buildSummarisePageAction(pageNumber, sel?.text));
    selection.clear();
  };

  const matchedTerms = captured ? matchTechnicalTerms(captured.text, doc.key_terms) : [];
  const defineLabel = matchedTerms.length === 1 ? `Define “${matchedTerms[0]}”` : "Define";
  const pageLabel = captured ? `Summarise page ${captured.pageNumber}` : "Summarise this page";

  return (
    <div
      role="toolbar"
      aria-label="Selected text"
      className="pp-ui tw:flex tw:max-w-[calc(100vw-1rem)] tw:flex-wrap tw:items-center tw:justify-center tw:gap-0.5 tw:rounded-2xl tw:border tw:border-border tw:bg-popover tw:p-1 tw:text-popover-foreground tw:shadow-lg tw:md:flex-nowrap tw:md:rounded-full"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {editable && (
        <>
          <div className="tw:flex tw:items-center" role="group" aria-label="Highlight in a colour">
            {ANNOTATION_COLORS.map((c) => (
              <Tip key={c.value} label={`Highlight: ${describe(c.value)}`}>
                <button
                  type="button"
                  aria-label={`Highlight ${c.name.toLowerCase()}`}
                  className="tw:size-7 tw:rounded-full tw:p-1 tw:hover:bg-accent"
                  onClick={() => void mark("highlight", c.value)}
                >
                  <span
                    className="tw:block tw:size-full tw:rounded-full tw:ring-1 tw:ring-black/10"
                    style={{ background: c.value, boxShadow: c.value === current ? "0 0 0 2px var(--popover), 0 0 0 3.5px var(--ring)" : undefined }}
                  />
                </button>
              </Tip>
            ))}
          </div>
          <Separator orientation="vertical" className="tw:mx-0.5 tw:h-5" />
          {MARKUP_STYLES.filter((m) => m.kind !== "highlight").map(({ kind, label, Icon }) => (
            <Tip key={kind} label={`${label} (${describe(current).toLowerCase() || "current colour"})`}>
              <Button variant="ghost" size="icon-sm" className="tw:relative tw:rounded-full" aria-label={label} onClick={() => void mark(kind)}>
                <Icon />
                <span
                  aria-hidden
                  className="tw:pointer-events-none tw:absolute tw:bottom-[3px] tw:left-1/2 tw:h-[3px] tw:w-3 tw:-translate-x-1/2 tw:rounded-full"
                  style={{ background: current }}
                />
              </Button>
            </Tip>
          ))}
          <Tip label="Highlight and comment">
            <Button variant="ghost" size="icon-sm" className="tw:rounded-full" aria-label="Highlight and comment" onClick={() => void mark("highlight", current, true)}>
              <MessageSquarePlus />
            </Button>
          </Tip>
          <Separator orientation="vertical" className="tw:mx-0.5 tw:h-5" />
        </>
      )}
      <Tip label="Add to notebook as quote">
        <Button
          variant="ghost"
          size="icon-sm"
          className="tw:rounded-full"
          aria-label="Add to notebook"
          onClick={() => void quoteToNotebook()}
        >
          <NotebookPen />
        </Button>
      </Tip>
      <div className="tw:flex tw:items-center" role="group" aria-label="AI actions">
        <Tip label="Ask PaperPal about this">
          <Button
            variant="ghost"
            size="sm"
            className="tw:rounded-l-full tw:rounded-r-none tw:pr-1.5"
            onClick={() => void handleAsk()}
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
              className="pp-bar-zoom tw:w-8 tw:rounded-l-none tw:rounded-r-full tw:px-0 tw:md:w-6"
              aria-label="More AI actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="Explain, Define, Summarise page"
            >
              <ChevronDown className="tw:size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent
            role="menu"
            aria-label="More AI actions"
            align="center"
            sideOffset={6}
            className="tw:w-56 tw:rounded-xl tw:p-1.5 tw:shadow-xl"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => void handleExplain()}>
              <HelpCircle /> Explain
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => void handleDefine()}>
              <BookOpen /> <span className="tw:truncate">{defineLabel}</span>
            </button>
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => void handleSummarisePage()}>
              <FileText /> {pageLabel}
            </button>
            <Separator className="tw:my-1" />
            <button type="button" role="menuitem" className={MENU_ITEM_CLS} onClick={() => void handleAsk()}>
              <Sparkles /> Ask a question…
            </button>
          </PopoverContent>
        </Popover>
      </div>
      <Tip label="Copy">
        <Button
          variant="ghost"
          size="icon-sm"
          className="tw:rounded-full"
          aria-label="Copy"
          onClick={async () => {
            await navigator.clipboard.writeText(await selection.readText());
            toast.success("Copied");
          }}
        >
          <Copy />
        </Button>
      </Tip>
    </div>
  );
}
