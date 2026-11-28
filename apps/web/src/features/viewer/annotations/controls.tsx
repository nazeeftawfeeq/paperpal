/**
 * Small controls shared by the tool options row, the bar over selected text and an annotation's
 * card: colour swatches (with each colour's meaning) and the text markup styles.
 */
import { Highlighter, LineSquiggle, Strikethrough, Underline, type LucideIcon } from "lucide-react";
import type { AnnotationPatch as EnginePatch } from "@embedpdf/react/annotation";

import { cn } from "../../../lib/utils";
import { handleRadioGroupKeyDown } from "../shell/a11y";
import { useColorMeanings } from "./ColorMeanings";
import type { TextMarkupKind } from "./sync";

// eslint-disable-next-line react-refresh/only-export-components
export const MARKUP_STYLES: readonly { kind: TextMarkupKind; label: string; Icon: LucideIcon }[] = [
  { kind: "highlight", label: "Highlight", Icon: Highlighter },
  { kind: "underline", label: "Underline", Icon: Underline },
  { kind: "strikeout", label: "Strike through", Icon: Strikethrough },
  { kind: "squiggly", label: "Squiggly underline", Icon: LineSquiggle },
];

/**
 * The engine patch that turns text markup into another markup kind. The engine keeps it the
 * same annotation (same name, same ref); only a highlight is multiplied with the page.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function markupPatch(kind: TextMarkupKind): EnginePatch {
  return { subtype: kind, blendMode: kind === "highlight" ? "multiply" : "normal" } as EnginePatch;
}

/** A row of colour swatches, one of them chosen. Palette colours are labelled with their meaning. */
export function Swatches({
  label,
  colors,
  value,
  onPick,
  size = "md",
}: {
  label: string;
  colors: readonly { name: string; value: string }[];
  value: string;
  onPick: (color: string) => void;
  size?: "sm" | "md";
}) {
  const { describe } = useColorMeanings();
  return (
    <div className="tw:flex tw:items-center tw:gap-0.5" role="radiogroup" aria-label={label} onKeyDown={handleRadioGroupKeyDown}>
      {colors.map((c) => {
        const on = value.toUpperCase() === c.value;
        const title = describe(c.value) || c.name;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.name}
            title={title}
            className={cn(
              "tw:flex tw:items-center tw:justify-center tw:rounded-full tw:hover:bg-accent",
              size === "md" ? "tw:size-8" : "tw:size-7",
            )}
            onClick={() => onPick(c.value)}
          >
            <span
              className={cn(
                "tw:block tw:rounded-full tw:ring-1 tw:ring-black/15 tw:transition-transform",
                size === "md" ? "tw:size-5" : "tw:size-[18px]",
                on && "tw:scale-110 tw:ring-2 tw:ring-ring tw:ring-offset-2 tw:ring-offset-popover",
              )}
              style={{ background: c.value }}
            />
          </button>
        );
      })}
    </div>
  );
}
