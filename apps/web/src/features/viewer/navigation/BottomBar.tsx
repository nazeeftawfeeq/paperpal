/**
 * The floating pill at the bottom of the page area: page number, zoom, the tools, and undo and
 * redo. Below `md` it becomes a full-width bar. The active tool's colours and widths float above
 * it (ToolOptions).
 */
import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Eraser,
  Highlighter,
  Maximize,
  Minus,
  MousePointer2,
  MoveHorizontal,
  PenLine,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  StickyNote,
  Undo2,
} from "lucide-react";
import { useStage, useStageState } from "@embedpdf/react/stage";
import { useInteraction, useInteractionState } from "@embedpdf/react/interaction";
import { useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useHistory, useHistoryState } from "@embedpdf/react/history";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { Separator } from "../../../components/ui/separator";
import { Tip } from "../../../components/ui/tooltip";
import { cn } from "../../../lib/utils";
import { useViewer } from "../store";
import { canAnnotate } from "../annotations/sync";
import { TOOLS_WITH_OPTIONS } from "../annotations/palette";
import { ERASER_TOOL } from "../annotations/eraserGeometry";
import { ToolOptions } from "./ToolOptions";
import { shortcutText as keys } from "../commands/keys";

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
  const mode = useStageState((s) => s.zoomMode);
  const rotation = useStageState((s) => s.viewRotation);
  const [presetsOpen, setPresetsOpen] = useState(false);
  const fittingWidth = mode === "fit-width";
  const presets: { label: string; run: () => void; on: boolean; keys?: string }[] = [
    { label: "Fit width", run: () => stage.fitWidth(), on: mode === "fit-width", keys: "Mod+2" },
    { label: "Fit page", run: () => stage.fitPage(), on: mode === "fit-page", keys: "Mod+0" },
    ...[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((level) => ({
      label: `${level * 100}%`,
      run: () => stage.zoomTo(level),
      on: mode === "custom" && Math.abs(zoom - level) < 0.005,
      keys: level === 1 ? "Mod+1" : undefined,
    })),
  ];
  const row =
    "tw:flex tw:w-full tw:items-center tw:gap-2 tw:rounded-md tw:px-2 tw:py-1.5 tw:text-left tw:text-sm tw:hover:bg-accent tw:[&_svg]:size-4 tw:[&_svg]:text-muted-foreground";
  return (
    <div className="tw:flex tw:shrink-0 tw:items-center">
      <Tip label={`Zoom out (${keys("Mod+-")})`}>
        {/* Phones pinch to zoom, so the buttons only show from md up. */}
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" className="tw:hidden tw:md:inline-flex" onClick={() => stage.zoomOut()}>
          <Minus />
        </Button>
      </Tip>
      <Popover open={presetsOpen} onOpenChange={setPresetsOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Zoom and rotation"
            className="tw:flex tw:h-8 tw:min-w-14 tw:items-center tw:justify-center tw:gap-0.5 tw:rounded-md tw:px-1 tw:text-sm tw:tabular-nums tw:hover:bg-accent"
          >
            {Math.round(zoom * 100)}%
            <ChevronDown className="tw:size-3 tw:text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" className="tw:w-52 tw:p-1">
          {presets.map(({ label, run, on, keys: k }) => (
            <button
              key={label}
              type="button"
              aria-pressed={on}
              className={row}
              onClick={() => {
                run();
                setPresetsOpen(false);
              }}
            >
              <span className="tw:flex tw:size-4 tw:items-center">{on && <Check />}</span>
              <span className="tw:flex-1">{label}</span>
              {k && <span className="tw:text-xs tw:text-muted-foreground">{keys(k)}</span>}
            </button>
          ))}
          <Separator className="tw:my-1" />
          <button type="button" className={row} onClick={() => stage.rotateViewBy(-90)}>
            <RotateCcw /> <span className="tw:flex-1">Rotate left</span>
            <span className="tw:text-xs tw:text-muted-foreground">{keys("Shift+R")}</span>
          </button>
          <button type="button" className={row} onClick={() => stage.rotateViewBy(90)}>
            <RotateCw /> <span className="tw:flex-1">Rotate right</span>
            <span className="tw:text-xs tw:text-muted-foreground">R</span>
          </button>
          {rotation !== 0 && (
            <p className="tw:px-2 tw:pt-1 tw:pb-0.5 tw:text-xs tw:text-muted-foreground">
              Turned {rotation}°. Only your view turns; the PDF doesn't change.
            </p>
          )}
        </PopoverContent>
      </Popover>
      <Tip label={`Zoom in (${keys("Mod+=")})`}>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" className="tw:hidden tw:md:inline-flex" onClick={() => stage.zoomIn()}>
          <Plus />
        </Button>
      </Tip>
      {/* One button for the two fits: fit width, or the whole page when already fitting the width. */}
      <Tip label={fittingWidth ? `Fit page (${keys("Mod+0")})` : `Fit width (${keys("Mod+2")})`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={fittingWidth ? "Fit page" : "Fit width"}
          className="tw:hidden tw:md:inline-flex"
          onClick={() => (fittingWidth ? stage.fitPage() : stage.fitWidth())}
        >
          {fittingWidth ? <Maximize /> : <MoveHorizontal />}
        </Button>
      </Tip>
    </div>
  );
}

function ToolButton({
  active,
  label,
  onClick,
  swatch,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  /** The tool's current colour, shown as a bar under the icon. */
  swatch?: string;
  children: React.ReactNode;
}) {
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        aria-pressed={active}
        className={cn("tw:relative", active && "tw:bg-primary tw:text-primary-foreground tw:hover:bg-primary/90 tw:hover:text-primary-foreground")}
        onClick={onClick}
      >
        {children}
        {swatch && (
          <span
            aria-hidden
            className="tw:pointer-events-none tw:absolute tw:bottom-[3px] tw:left-1/2 tw:h-[3px] tw:w-3.5 tw:-translate-x-1/2 tw:rounded-full tw:ring-1 tw:ring-black/20"
            style={{ background: swatch }}
          />
        )}
      </Button>
    </Tip>
  );
}

function ToolPalette() {
  const { role, highlightTool, toolOptionsOpen, setToolOptionsOpen } = useViewer();
  const interaction = useInteraction();
  const active = useInteractionState((s) => s.activeToolId);
  const highlightDefaults = useAnnotationDefaults("highlight") as { color?: string };
  const inkDefaults = useAnnotationDefaults("ink") as { color?: string };
  if (!canAnnotate(role)) return null;

  const highlighting = active === "highlight" || active === "ink-highlight";
  /** Pick a tool. On the active tool: show or hide its options, or go back to Select. */
  const use = (tool: string, isActive = active === tool) => {
    if (isActive && active && TOOLS_WITH_OPTIONS.has(active)) setToolOptionsOpen(!toolOptionsOpen);
    else if (isActive) interaction.activateTool("pointer");
    else if (interaction.hasTool(tool)) interaction.activateTool(tool);
  };

  return (
    <div className="tw:flex tw:shrink-0 tw:items-center tw:gap-0.5">
      <ToolButton label="Select (V)" active={active === "pointer"} onClick={() => use("pointer")}>
        <MousePointer2 />
      </ToolButton>
      <ToolButton
        label="Highlight (H)"
        active={highlighting}
        swatch={highlightDefaults.color}
        onClick={() => use(highlightTool, highlighting)}
      >
        <Highlighter />
      </ToolButton>
      <ToolButton label="Note (N)" active={active === "note"} onClick={() => use("note")}>
        <StickyNote />
      </ToolButton>
      <ToolButton label="Draw (D)" active={active === "ink"} swatch={inkDefaults.color} onClick={() => use("ink")}>
        <PenLine />
      </ToolButton>
      <ToolButton label="Eraser (E): drag over your drawings and highlights" active={active === ERASER_TOOL} onClick={() => use(ERASER_TOOL)}>
        <Eraser />
      </ToolButton>
    </div>
  );
}

/**
 * Undo and redo. In the desktop pill they always show; on phones the bar has no room, so they
 * float above its right end, and only while there is something to undo or redo.
 */
function UndoRedo({ floating = false }: { floating?: boolean }) {
  const history = useHistory();
  const canUndo = useHistoryState((s) => s.canUndo);
  const canRedo = useHistoryState((s) => s.canRedo);
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  if (floating && !canUndo && !canRedo) return null;
  return (
    <div
      className={cn(
        "tw:flex tw:shrink-0 tw:items-center tw:gap-0.5",
        floating &&
          "pp-ui tw:pointer-events-auto tw:rounded-full tw:border tw:border-border tw:bg-popover/95 tw:p-0.5 tw:text-popover-foreground tw:shadow-lg tw:backdrop-blur",
      )}
    >
      <Tip label={mac ? "Undo (⌘Z)" : "Undo (Ctrl+Z)"}>
        <Button variant="ghost" size="icon-sm" aria-label="Undo" disabled={!canUndo} onClick={() => history.undo()}>
          <Undo2 />
        </Button>
      </Tip>
      <Tip label={mac ? "Redo (⇧⌘Z)" : "Redo (Ctrl+Y)"}>
        <Button variant="ghost" size="icon-sm" aria-label="Redo" disabled={!canRedo} onClick={() => history.redo()}>
          <Redo2 />
        </Button>
      </Tip>
    </div>
  );
}

export function BottomBar() {
  const { role } = useViewer();
  const editable = canAnnotate(role);
  return (
    <div className="tw:relative">
      {editable && (
        // Above the pill (the bar on phones): undo and redo on phones, and the tool's options.
        <div className="tw:pointer-events-none tw:absolute tw:inset-x-0 tw:bottom-full tw:mb-2 tw:flex tw:flex-col tw:items-center tw:gap-2">
          <div className="tw:mr-2 tw:self-end tw:md:hidden">
            <UndoRedo floating />
          </div>
          <ToolOptions />
        </div>
      )}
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
        {editable && (
          <>
            <Separator orientation="vertical" className="tw:h-5" />
            <ToolPalette />
            <Separator orientation="vertical" className="tw:hidden tw:h-5 tw:md:block" />
            <div className="tw:hidden tw:md:flex">
              <UndoRedo />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
