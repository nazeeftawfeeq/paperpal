/**
 * The floating bar over selected text: highlight in a colour (each colour shows its meaning),
 * underline, strike through or squiggle in the colour used last, highlight with a comment, ask
 * the AI about the passage (it arrives as a quote above the AI tab's input) and copy. Mounted in
 * the Stage overlay through EmbedPDF's <SelectionMenu>, which places it and hides it mid-drag.
 * Viewers only get Ask and Copy.
 */
import { Copy, MessageSquarePlus, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useSelection } from "@embedpdf/react/selection";

import { Button } from "../../../components/ui/button";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { useViewer } from "../store";
import { canAnnotate, type TextMarkupKind } from "./sync";
import { ANNOTATION_COLORS } from "./palette";
import { MARKUP_STYLES } from "./controls";
import { useColorMeanings } from "./ColorMeanings";
import { MAX_QUOTE_CHARS } from "../panels/ai/citations";

const MARKUP_TOOLS: TextMarkupKind[] = ["highlight", "underline", "strikeout", "squiggly"];

export function SelectionToolbar() {
  const { role, askAI } = useViewer();
  const annotation = useAnnotation();
  const selection = useSelection();
  const { describe } = useColorMeanings();
  const current = ((useAnnotationDefaults("highlight") as { color?: string }).color ?? ANNOTATION_COLORS[0].value).toUpperCase();
  const editable = canAnnotate(role);

  /** Mark the selected text in `color` (the colour every markup and the highlighter use next). */
  const mark = async (kind: TextMarkupKind, color = current, select = false) => {
    for (const tool of [...MARKUP_TOOLS, "ink-highlight"]) annotation.tools.updateDefaults(tool, { color });
    const { annotations } = await annotation.createFromSelection(kind);
    if (select && annotations[0]) annotation.selection.select([annotations[0].ref]);
  };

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
      <Tip label="Ask PaperPal about this">
        <Button
          variant="ghost"
          size="sm"
          className="tw:rounded-full"
          onClick={async () => {
            const text = (await selection.readText()).trim();
            if (text) askAI(text.slice(0, MAX_QUOTE_CHARS));
            selection.clear();
          }}
        >
          <Sparkles /> Ask
        </Button>
      </Tip>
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
