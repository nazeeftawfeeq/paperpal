/**
 * The active tool's options, in a row that floats above the tool pill (above the bar on phones):
 * the highlighter's mode (text or freehand), colours and widths; the pen's colours and widths;
 * an area's colour; a text box's colour and size; the eraser's mode (whole or part). It opens
 * whenever another tool is picked (ToolSettings) and a tap on the active tool's button hides or
 * shows it. Palette colours show their meaning (ColorMeanings) on hover.
 */
import { Brush, Eraser, Scissors, TextCursor, type LucideIcon } from "lucide-react";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useInteraction, useInteractionState } from "@embedpdf/react/interaction";

import { Separator } from "../../../components/ui/separator";
import { cn } from "../../../lib/utils";
import { handleRadioGroupKeyDown } from "../shell/a11y";
import { useViewer, type EraserMode, type HighlightTool } from "../store";
import { ANNOTATION_COLORS, FONT_SIZES, HIGHLIGHTER_WIDTHS, INK_COLORS, INK_WIDTHS, TOOLS_WITH_OPTIONS } from "../annotations/palette";
import { Swatches } from "../annotations/controls";
import { ERASER_TOOL } from "../annotations/eraserGeometry";
import { FREETEXT_DEFAULT_COLOR, FREETEXT_DEFAULT_SIZE } from "../annotations/sync";

type Defaults = { color?: string; strokeWidth?: number; fontColor?: string; fontSize?: number };

/** The tools that share the highlighter's colour. */
const HIGHLIGHT_COLOR_TOOLS = ["highlight", "ink-highlight", "underline", "strikeout", "squiggly"];

const HIGHLIGHT_MODES = [
  { value: "highlight" as const, label: "Text", hint: "Highlight text you select", Icon: TextCursor },
  { value: "ink-highlight" as const, label: "Freehand", hint: "Highlight freehand, like a marker (for scans and figures)", Icon: Brush },
];

const ERASER_MODES = [
  { value: "whole" as const, label: "Whole", hint: "Erase whole drawings and highlights", Icon: Eraser },
  { value: "part" as const, label: "Part", hint: "Erase only the part of a drawing you drag over", Icon: Scissors },
];

/** Two modes as one pill-shaped radio group. Icons only on phones, so the modes and the colours share a line. */
function Modes<T extends string>({
  label,
  value,
  modes,
  onPick,
}: {
  label: string;
  value: T;
  modes: readonly { value: T; label: string; hint: string; Icon: LucideIcon }[];
  onPick: (value: T) => void;
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-full bg-muted p-0.5" role="radiogroup" aria-label={label} onKeyDown={handleRadioGroupKeyDown}>
      {modes.map(({ value: v, label: l, hint, Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={l}
          title={hint}
          className={cn(
            "flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground",
            value === v && "bg-background text-foreground shadow-sm",
          )}
          onClick={() => onPick(v)}
        >
          <Icon className="size-3.5" /> <span className="hidden md:inline">{l}</span>
        </button>
      ))}
    </div>
  );
}

function Widths({
  label,
  widths,
  value,
  color,
  translucent = false,
  previewPx,
  onPick,
}: {
  label: string;
  widths: readonly number[];
  value: number | undefined;
  color: string;
  translucent?: boolean;
  /** How thick the preview line for a width is, in pixels. */
  previewPx: (width: number) => number;
  onPick: (width: number) => void;
}) {
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label={label} onKeyDown={handleRadioGroupKeyDown}>
      {widths.map((w) => (
        <button
          key={w}
          type="button"
          role="radio"
          aria-checked={value === w}
          aria-label={`${w} pt`}
          title={`${w} pt`}
          className={cn(
            "flex size-8 items-center justify-center rounded-md hover:bg-accent",
            value === w && "bg-accent ring-1 ring-ring",
          )}
          onClick={() => onPick(w)}
        >
          <span
            className="block w-4 rounded-full"
            style={{ height: previewPx(w), background: color, opacity: translucent ? 0.6 : 1 }}
          />
        </button>
      ))}
    </div>
  );
}

function FontSizes({ value, onPick }: { value: number; onPick: (size: number) => void }) {
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Text size" onKeyDown={handleRadioGroupKeyDown}>
      {FONT_SIZES.map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          aria-label={`${s} pt`}
          title={`${s} pt`}
          className={cn(
            "flex h-8 min-w-8 items-center justify-center rounded-md px-1 text-xs tabular-nums hover:bg-accent",
            value === s && "bg-accent font-semibold ring-1 ring-ring",
          )}
          onClick={() => onPick(s)}
        >
          {s}
        </button>
      ))}
    </div>
  );
}

export function ToolOptions() {
  const { setHighlightTool, toolOptionsOpen, eraserMode, setEraserMode } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const active = useInteractionState((s) => s.activeToolId);
  const highlight = useAnnotationDefaults("highlight") as Defaults;
  const marker = useAnnotationDefaults("ink-highlight") as Defaults;
  const ink = useAnnotationDefaults("ink") as Defaults;
  const note = useAnnotationDefaults("note") as Defaults;
  const area = useAnnotationDefaults("square") as Defaults;
  const text = useAnnotationDefaults("free-text") as Defaults;
  if (!toolOptionsOpen || !active || !TOOLS_WITH_OPTIONS.has(active)) return null;

  const row = (label: string, children: React.ReactNode) => (
    <div
      role="toolbar"
      aria-label={label}
      className={cn(
        " pointer-events-auto flex max-w-[calc(100vw-1rem)] flex-wrap items-center justify-center gap-x-2 gap-y-1",
        "rounded-2xl border border-border bg-popover/95 px-2 py-1 text-popover-foreground shadow-lg backdrop-blur",
        "md:flex-nowrap md:rounded-full",
      )}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
  const divider = <Separator orientation="vertical" className="hidden h-5 md:block" />;

  if (active === ERASER_TOOL) {
    return row("Eraser options", <Modes<EraserMode> label="Eraser" value={eraserMode} modes={ERASER_MODES} onPick={setEraserMode} />);
  }

  if (active === "note") {
    return row(
      "Comment pin options",
      <Swatches label="Pin colour" colors={ANNOTATION_COLORS} value={note.color ?? ""} onPick={(color) => annotation.tools.updateDefaults("note", { color })} />,
    );
  }

  if (active === "square") {
    return row(
      "Area options",
      <Swatches label="Area colour" colors={ANNOTATION_COLORS} value={area.color ?? ""} onPick={(color) => annotation.tools.updateDefaults("square", { color })} />,
    );
  }

  if (active === "free-text") {
    return row(
      "Text box options",
      <>
        <Swatches
          label="Text colour"
          colors={INK_COLORS}
          value={text.fontColor ?? FREETEXT_DEFAULT_COLOR}
          onPick={(fontColor) => annotation.tools.updateDefaults("free-text", { fontColor })}
        />
        {divider}
        <FontSizes value={text.fontSize ?? FREETEXT_DEFAULT_SIZE} onPick={(fontSize) => annotation.tools.updateDefaults("free-text", { fontSize })} />
      </>,
    );
  }

  if (active === "ink") {
    return row(
      "Pen options",
      <>
        <Swatches label="Pen colour" colors={INK_COLORS} value={ink.color ?? ""} onPick={(color) => annotation.tools.updateDefaults("ink", { color })} />
        {divider}
        <Widths
          label="Pen width"
          widths={INK_WIDTHS}
          value={ink.strokeWidth}
          color={ink.color ?? "#212529"}
          previewPx={(w) => Math.min(10, Math.max(1.5, w * 1.25))}
          onPick={(strokeWidth) => annotation.tools.updateDefaults("ink", { strokeWidth })}
        />
      </>,
    );
  }

  const color = highlight.color ?? "#FFD54F";
  return row(
    "Highlighter options",
    <>
      <Modes<HighlightTool>
        label="Highlighter"
        value={active as HighlightTool}
        modes={HIGHLIGHT_MODES}
        onPick={(tool) => {
          setHighlightTool(tool);
          interaction.activateTool(tool);
        }}
      />
      {divider}
      <Swatches
        label="Highlighter colour"
        colors={ANNOTATION_COLORS}
        value={color}
        // One colour for both modes, and for the underline, strike-through and squiggle.
        onPick={(c) => {
          for (const tool of HIGHLIGHT_COLOR_TOOLS) annotation.tools.updateDefaults(tool, { color: c });
        }}
      />
      {active === "ink-highlight" && (
        <>
          {divider}
          <Widths
            label="Highlighter width"
            widths={HIGHLIGHTER_WIDTHS}
            value={marker.strokeWidth}
            color={marker.color ?? color}
            translucent
            previewPx={(w) => w / 2.2}
            onPick={(strokeWidth) => annotation.tools.updateDefaults("ink-highlight", { strokeWidth })}
          />
        </>
      )}
    </>,
  );
}
