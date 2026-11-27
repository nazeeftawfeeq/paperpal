/**
 * The active drawing tool's options, in a row that floats above the tool pill (above the bar
 * on phones): the highlighter's mode (text or freehand), colours and widths. It opens whenever
 * another tool is picked (ToolSettings) and a tap on the active tool's button hides or shows it.
 */
import { Brush, TextCursor } from "lucide-react";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useInteraction, useInteractionState } from "@embedpdf/react/interaction";

import { Separator } from "../../../components/ui/separator";
import { cn } from "../../../lib/utils";
import { useViewer, type HighlightTool } from "../store";
import { ANNOTATION_COLORS, HIGHLIGHTER_WIDTHS, INK_COLORS, INK_WIDTHS, TOOLS_WITH_OPTIONS } from "../annotations/palette";

type Defaults = { color?: string; strokeWidth?: number };

function Swatches({
  label,
  colors,
  value,
  onPick,
}: {
  label: string;
  colors: readonly { name: string; value: string }[];
  value: string;
  onPick: (color: string) => void;
}) {
  return (
    <div className="tw:flex tw:items-center tw:gap-0.5" role="radiogroup" aria-label={label}>
      {colors.map((c) => {
        const on = value.toUpperCase() === c.value;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.name}
            title={c.name}
            className="tw:flex tw:size-8 tw:items-center tw:justify-center tw:rounded-full tw:hover:bg-accent"
            onClick={() => onPick(c.value)}
          >
            <span
              className={cn(
                "tw:block tw:size-5 tw:rounded-full tw:ring-1 tw:ring-black/15 tw:transition-transform",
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
    <div className="tw:flex tw:items-center tw:gap-0.5" role="radiogroup" aria-label={label}>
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

function HighlightMode({ value, onPick }: { value: HighlightTool; onPick: (tool: HighlightTool) => void }) {
  const modes = [
    { tool: "highlight" as const, label: "Text", hint: "Highlight text you select", Icon: TextCursor },
    { tool: "ink-highlight" as const, label: "Freehand", hint: "Highlight freehand, like a marker (for scans and figures)", Icon: Brush },
  ];
  return (
    <div className="tw:flex tw:items-center tw:gap-0.5 tw:rounded-full tw:bg-muted tw:p-0.5" role="radiogroup" aria-label="Highlighter">
      {modes.map(({ tool, label, hint, Icon }) => (
        <button
          key={tool}
          type="button"
          role="radio"
          aria-checked={value === tool}
          aria-label={label}
          title={hint}
          className={cn(
            "tw:flex tw:h-7 tw:items-center tw:gap-1 tw:rounded-full tw:px-2.5 tw:text-xs tw:font-medium tw:text-muted-foreground tw:hover:text-foreground",
            value === tool && "tw:bg-background tw:text-foreground tw:shadow-sm",
          )}
          onClick={() => onPick(tool)}
        >
          {/* Icons only on phones, so the mode and the colours share one line. */}
          <Icon className="tw:size-3.5" /> <span className="tw:hidden tw:md:inline">{label}</span>
        </button>
      ))}
    </div>
  );
}

export function ToolOptions() {
  const { setHighlightTool, toolOptionsOpen } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const active = useInteractionState((s) => s.activeToolId);
  const highlight = useAnnotationDefaults("highlight") as Defaults;
  const marker = useAnnotationDefaults("ink-highlight") as Defaults;
  const ink = useAnnotationDefaults("ink") as Defaults;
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
      <HighlightMode
        value={active as HighlightTool}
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
        // One colour for both modes, so switching mode keeps it.
        onPick={(c) => {
          annotation.tools.updateDefaults("highlight", { color: c });
          annotation.tools.updateDefaults("ink-highlight", { color: c });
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
