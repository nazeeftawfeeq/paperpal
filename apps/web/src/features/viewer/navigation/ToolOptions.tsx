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
    <div className="tw:flex tw:items-center tw:gap-0.5 tw:rounded-full tw:bg-muted tw:p-0.5" role="radiogroup" aria-label={label} onKeyDown={handleRadioGroupKeyDown}>
      {modes.map(({ value: v, label: l, hint, Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={l}
          title={hint}
          className={cn(
            "tw:flex tw:h-7 tw:items-center tw:gap-1 tw:rounded-full tw:px-2.5 tw:text-xs tw:font-medium tw:text-muted-foreground tw:hover:text-foreground",
            value === v && "tw:bg-background tw:text-foreground tw:shadow-sm",
          )}
          onClick={() => onPick(v)}
        >
          <Icon className="tw:size-3.5" /> <span className="tw:hidden tw:md:inline">{l}</span>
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
    <div className="tw:flex tw:items-center tw:gap-0.5" role="radiogroup" aria-label={label} onKeyDown={handleRadioGroupKeyDown}>
      {widths.map((w) => (
        <button
          key={w}
          type="button"
          role="radio"
          aria-checked={value === w}
          aria-label={`${w} pt`}
          title={`${w} pt`}
          className={cn(
            "tw:flex tw:size-8 tw:items-center tw:justify-center tw:rounded-md tw:hover:bg-accent",
            value === w && "tw:bg-accent tw:ring-1 tw:ring-ring",
          )}
          onClick={() => onPick(w)}
        >
          <span
            className="tw:block tw:w-4 tw:rounded-full"
            style={{ height: previewPx(w), background: color, opacity: translucent ? 0.6 : 1 }}
          />
        </button>
      ))}
    </div>
  );
}

function FontSizes({ value, onPick }: { value: number; onPick: (size: number) => void }) {
  return (
    <div className="tw:flex tw:items-center tw:gap-0.5" role="radiogroup" aria-label="Text size" onKeyDown={handleRadioGroupKeyDown}>
      {FONT_SIZES.map((s) => (
        <button
          key={s}
          type="button"
          role="radio"
          aria-checked={value === s}
          aria-label={`${s} pt`}
          title={`${s} pt`}
          className={cn(
            "tw:flex tw:h-8 tw:min-w-8 tw:items-center tw:justify-center tw:rounded-md tw:px-1 tw:text-xs tw:tabular-nums tw:hover:bg-accent",
            value === s && "tw:bg-accent tw:font-semibold tw:ring-1 tw:ring-ring",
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
        "pp-ui tw:pointer-events-auto tw:flex tw:max-w-[calc(100vw-1rem)] tw:flex-wrap tw:items-center tw:justify-center tw:gap-x-2 tw:gap-y-1",
        "tw:rounded-2xl tw:border tw:border-border tw:bg-popover/95 tw:px-2 tw:py-1 tw:text-popover-foreground tw:shadow-lg tw:backdrop-blur",
        "tw:md:flex-nowrap tw:md:rounded-full",
      )}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
  const divider = <Separator orientation="vertical" className="tw:hidden tw:h-5 tw:md:block" />;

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
