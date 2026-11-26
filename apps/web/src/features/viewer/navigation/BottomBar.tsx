/**
 * The floating pill at the bottom of the page area: page number, zoom and the tools.
 * Below `md` it becomes a full-width bar.
 */
import { useEffect, useState } from "react";
import { ChevronDown, Eraser, Highlighter, Minus, MousePointer2, MoveHorizontal, PenLine, Plus, StickyNote } from "lucide-react";
import { useStage, useStageState } from "@embedpdf/react/stage";
import { useInteraction, useInteractionState } from "@embedpdf/react/interaction";
import { useAnnotation, useAnnotationDefaults } from "@embedpdf/react/annotation";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { useViewer } from "../store";
import { canAnnotate } from "../annotations/sync";
import { ANNOTATION_COLORS, INK_COLORS, INK_WIDTHS } from "../annotations/palette";

function PageInput() {
  const stage = useStage();
  const pageIndex = useStageState((s) => s.currentPageIndex);
  const pageCount = useStageState((s) => s.pageCount);
  const [value, setValue] = useState(String(pageIndex + 1));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setValue(String(pageIndex + 1));
  }, [pageIndex, editing]);

  return (
    <form
      className="tw:flex tw:shrink-0 tw:items-center tw:gap-1 tw:px-1 tw:text-sm tw:whitespace-nowrap tw:tabular-nums"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(value);
        if (Number.isInteger(n) && n >= 1 && n <= pageCount) stage.goToPage(n - 1);
        setEditing(false);
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <input
        aria-label="Page number"
        inputMode="numeric"
        className="tw:h-7 tw:w-10 tw:rounded-md tw:text-center tw:outline-none tw:hover:bg-accent tw:focus:bg-accent"
        value={value}
        onFocus={(e) => {
          setEditing(true);
          e.target.select();
        }}
        onBlur={() => setEditing(false)}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
      />
      <span className="tw:text-muted-foreground">/&nbsp;{pageCount}</span>
    </form>
  );
}

function ZoomControls() {
  const stage = useStage();
  const zoom = useStageState((s) => s.zoomLevel);
  return (
    <div className="tw:flex tw:shrink-0 tw:items-center">
      <Tip label="Zoom out (Ctrl −)">
        {/* Phones pinch to zoom, so the buttons only show from md up. */}
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" className="tw:hidden tw:md:inline-flex" onClick={() => stage.zoomOut()}>
          <Minus />
        </Button>
      </Tip>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Zoom presets"
            className="tw:flex tw:h-8 tw:min-w-14 tw:items-center tw:justify-center tw:gap-0.5 tw:rounded-md tw:px-1 tw:text-sm tw:tabular-nums tw:hover:bg-accent"
          >
            {Math.round(zoom * 100)}%
            <ChevronDown className="tw:size-3 tw:text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" className="tw:w-40 tw:p-1">
          {[
            ["Fit width", () => stage.fitWidth()],
            ["Fit page", () => stage.fitPage()],
            ["50%", () => stage.zoomTo(0.5)],
            ["100%", () => stage.zoomTo(1)],
            ["150%", () => stage.zoomTo(1.5)],
            ["200%", () => stage.zoomTo(2)],
          ].map(([label, run]) => (
            <button
              key={label as string}
              type="button"
              className="tw:flex tw:w-full tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:text-sm tw:hover:bg-accent"
              onClick={run as () => void}
            >
              {label as string}
            </button>
          ))}
        </PopoverContent>
      </Popover>
      <Tip label="Zoom in (Ctrl +)">
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" className="tw:hidden tw:md:inline-flex" onClick={() => stage.zoomIn()}>
          <Plus />
        </Button>
      </Tip>
      <Tip label="Fit width">
        <Button variant="ghost" size="icon-sm" aria-label="Fit width" className="tw:hidden tw:md:inline-flex" onClick={() => stage.fitWidth()}>
          <MoveHorizontal />
        </Button>
      </Tip>
    </div>
  );
}

function ToolButton({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-pressed={active}
        className={cn(active && "tw:bg-primary tw:text-primary-foreground tw:hover:bg-primary/90 tw:hover:text-primary-foreground")}
        onClick={onClick}
      >
        {children}
      </Button>
    </Tip>
  );
}

function Swatches({
  colors,
  value,
  onPick,
}: {
  colors: readonly { name: string; value: string }[];
  value: string;
  onPick: (c: string) => void;
}) {
  return (
    <div className="tw:flex tw:gap-1.5">
      {colors.map((c) => (
        <button
          key={c.value}
          type="button"
          aria-label={c.name}
          aria-pressed={value.toUpperCase() === c.value}
          className={cn(
            "tw:size-6 tw:rounded-full tw:ring-1 tw:ring-black/10",
            value.toUpperCase() === c.value && "tw:ring-2 tw:ring-ring tw:ring-offset-2 tw:ring-offset-popover",
          )}
          style={{ background: c.value }}
          onClick={() => onPick(c.value)}
        />
      ))}
    </div>
  );
}

function ToolPalette() {
  const { role, eraser, setEraser } = useViewer();
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const active = useInteractionState((s) => s.activeToolId);
  const highlightDefaults = useAnnotationDefaults("highlight") as { color?: string };
  const inkDefaults = useAnnotationDefaults("ink") as { color?: string; strokeWidth?: number };
  if (!canAnnotate(role)) return null;

  const use = (tool: string) => {
    setEraser(false);
    interaction.activateTool(active === tool ? "pointer" : tool);
  };
  const isOn = (tool: string) => !eraser && active === tool;

  return (
    <div className="tw:flex tw:shrink-0 tw:items-center tw:gap-0.5">
      <ToolButton label="Select (V)" active={isOn("pointer")} onClick={() => use("pointer")}>
        <MousePointer2 />
      </ToolButton>
      <div className="tw:flex tw:items-center">
        <ToolButton label="Highlight (H)" active={isOn("highlight")} onClick={() => use("highlight")}>
          <Highlighter style={{ color: isOn("highlight") ? undefined : highlightDefaults.color }} />
        </ToolButton>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Highlight colour" className="tw:-ml-1 tw:hidden tw:rounded tw:p-0.5 tw:text-muted-foreground tw:hover:bg-accent tw:md:inline-flex">
              <ChevronDown className="tw:size-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" className="tw:w-auto">
            <Swatches
              colors={ANNOTATION_COLORS}
              value={highlightDefaults.color ?? ""}
              onPick={(color) => {
                annotation.tools.updateDefaults("highlight", { color });
                use("highlight");
              }}
            />
          </PopoverContent>
        </Popover>
      </div>
      <ToolButton label="Note (N)" active={isOn("note")} onClick={() => use("note")}>
        <StickyNote />
      </ToolButton>
      <div className="tw:flex tw:items-center">
        <ToolButton label="Draw (D)" active={isOn("ink")} onClick={() => use("ink")}>
          <PenLine style={{ color: isOn("ink") ? undefined : inkDefaults.color }} />
        </ToolButton>
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label="Pen colour and width" className="tw:-ml-1 tw:hidden tw:rounded tw:p-0.5 tw:text-muted-foreground tw:hover:bg-accent tw:md:inline-flex">
              <ChevronDown className="tw:size-3" />
            </button>
          </PopoverTrigger>
          <PopoverContent side="top" className="tw:w-auto tw:space-y-3">
            <Swatches
              colors={INK_COLORS}
              value={inkDefaults.color ?? ""}
              onPick={(color) => {
                annotation.tools.updateDefaults("ink", { color });
                use("ink");
              }}
            />
            <div className="tw:flex tw:items-center tw:gap-1" role="radiogroup" aria-label="Pen width">
              {INK_WIDTHS.map((w) => (
                <button
                  key={w}
                  type="button"
                  role="radio"
                  aria-checked={inkDefaults.strokeWidth === w}
                  aria-label={`${w} pt`}
                  className={cn(
                    "tw:flex tw:size-8 tw:items-center tw:justify-center tw:rounded-md tw:hover:bg-accent",
                    inkDefaults.strokeWidth === w && "tw:bg-accent tw:ring-1 tw:ring-ring",
                  )}
                  onClick={() => {
                    annotation.tools.updateDefaults("ink", { strokeWidth: w });
                    use("ink");
                  }}
                >
                  <span className="tw:rounded-full tw:bg-foreground" style={{ width: w + 2, height: w + 2 }} />
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      </div>
      <ToolButton
        label="Eraser (E): click a drawing to remove it"
        active={eraser}
        onClick={() => {
          const on = !eraser;
          setEraser(on);
          interaction.activateTool("pointer");
        }}
      >
        <Eraser />
      </ToolButton>
    </div>
  );
}

export function BottomBar() {
  const { role } = useViewer();
  return (
    <div
      className={cn(
        "pp-ui tw:pointer-events-auto tw:flex tw:items-center tw:gap-1 tw:border-border tw:bg-popover/95 tw:text-popover-foreground tw:backdrop-blur",
        // phone: a full-width bar; md+: a floating pill
        "tw:w-full tw:justify-between tw:overflow-x-auto tw:border-t tw:px-0.5 tw:py-1 tw:pb-[max(0.25rem,env(safe-area-inset-bottom))]",
        "tw:md:w-auto tw:md:justify-start tw:md:rounded-full tw:md:border tw:md:px-2 tw:md:py-1 tw:md:shadow-lg",
      )}
    >
      <PageInput />
      <Separator orientation="vertical" className="tw:h-5" />
      <ZoomControls />
      {canAnnotate(role) && <Separator orientation="vertical" className="tw:h-5" />}
      <ToolPalette />
    </div>
  );
}
