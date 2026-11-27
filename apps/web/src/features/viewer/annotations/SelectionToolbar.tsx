/**
 * The floating toolbar over selected text: highlight in a colour, highlight with a
 * comment, ask the AI about the passage (it arrives as a quote above the AI tab's input), copy. Mounted in the Stage overlay through
 * EmbedPDF's <SelectionMenu>, which places it and hides it mid-drag.
 */
import { Copy, MessageSquarePlus, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { useAnnotation } from "@embedpdf/react/annotation";
import { useSelection } from "@embedpdf/react/selection";

import { Button } from "../../../components/ui/button";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { useViewer } from "../store";
import { canAnnotate } from "./sync";
import { ANNOTATION_COLORS } from "./palette";
import { MAX_QUOTE_CHARS } from "../panels/ai/citations";

export function SelectionToolbar() {
  const { role, askAI } = useViewer();
  const annotation = useAnnotation();
  const selection = useSelection();
  const editable = canAnnotate(role);

  const highlight = async (color: string, select = false) => {
    // Also the highlighter's next colour, in both its modes.
    annotation.tools.updateDefaults("highlight", { color });
    annotation.tools.updateDefaults("ink-highlight", { color });
    const { annotations } = await annotation.createFromSelection("highlight");
    if (select && annotations[0]) annotation.selection.select([annotations[0].ref]);
  };

  return (
    <div
      className="pp-ui tw:flex tw:items-center tw:gap-0.5 tw:rounded-full tw:border tw:border-border tw:bg-popover tw:p-1 tw:text-popover-foreground tw:shadow-lg"
      onPointerDown={(e) => e.stopPropagation()}
    >
      {editable && (
        <>
          {ANNOTATION_COLORS.map((c) => (
            <Tip key={c.value} label={`Highlight ${c.name.toLowerCase()}`}>
              <button
                type="button"
                aria-label={`Highlight ${c.name.toLowerCase()}`}
                className="tw:size-7 tw:rounded-full tw:p-1 tw:hover:bg-accent"
                onClick={() => void highlight(c.value)}
              >
                <span className="tw:block tw:size-full tw:rounded-full tw:ring-1 tw:ring-black/10" style={{ background: c.value }} />
              </button>
            </Tip>
          ))}
          <Tip label="Highlight and comment">
            <Button variant="ghost" size="icon-sm" className="tw:rounded-full" aria-label="Highlight and comment"
              onClick={() => void highlight(ANNOTATION_COLORS[0].value, true)}>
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
