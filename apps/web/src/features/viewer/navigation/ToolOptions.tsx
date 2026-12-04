/**
 * The active tool's options, in a row that floats above the tool pill (above the bar on phones):
 * the highlighter's mode (text or freehand), colours and widths; the pen's colours and widths;
 * an area's colour; a text box's colour and size; the eraser's mode (whole or part). It opens
 * whenever another tool is picked (ToolSettings) and a tap on the active tool's button hides or
 * shows it. Palette colours show their meaning (ColorMeanings) on hover.
 */
import { Brush, Crosshair, Eraser, TextCursor, type LucideIcon } from "lucide-react";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useInteraction, useInteractionState } from "@embedpdf/react/interaction";

import { Separator } from "../../../components/ui/separator";
import { cn } from "../../../lib/utils";
import { handleRadioGroupKeyDown } from "../shell/a11y";
import { useViewer, type EraserMode, type HighlightTool } from "../store";
import { ANNOTATION_COLORS, ERASER_SIZES, FONT_SIZES, HIGHLIGHTER_WIDTHS, INK_COLORS, INK_WIDTHS, TOOLS_WITH_OPTIONS, type EraserSize } from "../annotations/palette";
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
  { value: "whole" as const, label: "Stroke", hint: "Erase entire strokes and highlights", Icon: Eraser },
  { value: "part" as const, label: "Precision", hint: "Erase only where the eraser touches", Icon: Crosshair },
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
    <div
      className="flex items-center gap-0.5 rounded-full bg-muted/80 p-0.5 ring-1 ring-black/5 ring-inset dark:ring-white/6"
      role="radiogroup"
      aria-label={label}
      onKeyDown={handleRadioGroupKeyDown}
    >
      {modes.map(({ value: v, label: l, hint, Icon }) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          aria-label={l}
          title={hint}
          className={cn(
            "flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground transition-all duration-150 hover:text-foreground",
            value === v && "bg-background text-foreground shadow-xs ring-1 ring-black/5 dark:ring-white/10",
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
  shape = "bar",
  translucent = false,
  previewPx,
  onPick,
}: {
  label: string;
  widths: readonly number[];
  value: number | undefined;
  color: string;
  /** `"dot"` renders proportional circular nibs (Pen); `"bar"` renders chisel strokes (Highlighter). */
  shape?: "dot" | "bar";
  translucent?: boolean;
  /** Preview diameter (dot) or thickness (bar), in pixels. */
  previewPx: (width: number) => number;
  onPick: (width: number) => void;
}) {
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label={label} onKeyDown={handleRadioGroupKeyDown}>
      {widths.map((w) => {
        const size = previewPx(w);
        const selected = value === w;
        return (
          <button
            key={w}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={`${w} pt`}
            title={`${w} pt`}
            className={cn(
              "group flex size-8 items-center justify-center rounded-full transition-all duration-150 hover:bg-accent/70",
              selected && "bg-accent ring-1 ring-ring/75",
            )}
            onClick={() => onPick(w)}
          >
            <span
              className={cn(
                "block rounded-full ring-1 ring-black/15 transition-transform duration-150 dark:ring-white/20",
                shape === "dot" ? "group-hover:scale-110" : "w-4 group-hover:scale-105",
              )}
              style={{
                width: shape === "dot" ? size : undefined,
                height: size,
                background: color,
                opacity: translucent ? 0.65 : 1,
              }}
            />
          </button>
        );
      })}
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
            "flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 text-xs font-medium text-muted-foreground tabular-nums transition-all duration-150 hover:bg-accent/70 hover:text-foreground",
            value === s && "bg-accent font-semibold text-foreground ring-1 ring-ring/75",
          )}
          onClick={() => onPick(s)}
        >
          {s}
        </button>
      ))}
    </div>
  );
}

function EraserSizes({ value, onPick }: { value: EraserSize; onPick: (size: EraserSize) => void }) {
  return (
    <div className="flex items-center gap-0.5" role="radiogroup" aria-label="Eraser size" onKeyDown={handleRadioGroupKeyDown}>
      {ERASER_SIZES.map(({ id, label, radiusPx, previewPx }) => {
        const selected = value === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={label}
            title={`${label} eraser (${radiusPx * 2} px)`}
            className={cn(
              "group flex size-8 items-center justify-center rounded-full transition-all duration-150 hover:bg-accent/70",
              selected && "bg-accent ring-1 ring-ring/75",
            )}
            onClick={() => onPick(id)}
          >
            <span
              aria-hidden
              className={cn(
                "block rounded-full border-[1.5px] transition-all duration-150 group-hover:scale-105",
                selected
                  ? "border-foreground bg-foreground/20"
                  : "border-muted-foreground/70 bg-muted-foreground/10 group-hover:border-foreground/80 group-hover:bg-foreground/15",
              )}
              style={{ width: previewPx, height: previewPx }}
            />
          </button>
        );
      })}
    </div>
  );
}

export function ToolOptions() {
  const { setHighlightTool, toolOptionsOpen, eraserMode, setEraserMode, eraserSize, setEraserSize } = useViewer();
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
        "pointer-events-auto flex max-w-[calc(100vw-1rem)] flex-wrap items-center justify-center gap-x-2 gap-y-1",
        "rounded-2xl border border-border/80 bg-popover/95 px-2 py-1 text-popover-foreground shadow-lg shadow-black/8 backdrop-blur-md dark:shadow-black/30",
        "md:flex-nowrap md:rounded-full md:px-2.5",
      )}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {children}
    </div>
  );
  const divider = <Separator orientation="vertical" className="hidden h-5 md:block" />;

  if (active === ERASER_TOOL) {
    return row(
      "Eraser options",
      <>
        <Modes<EraserMode> label="Eraser" value={eraserMode} modes={ERASER_MODES} onPick={setEraserMode} />
        <Separator orientation="vertical" className="h-5" />
        <EraserSizes value={eraserSize} onPick={setEraserSize} />
      </>,
    );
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
          shape="dot"
          previewPx={(w) => (w <= 1 ? 5 : w <= 2 ? 7 : w <= 4 ? 10 : 14)}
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
