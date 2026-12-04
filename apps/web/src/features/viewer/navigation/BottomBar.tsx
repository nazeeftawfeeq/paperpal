/**
 * The floating pill at the bottom of the page area: page number, zoom, the tools in two groups
 * (marking: highlight, draw, erase; adding: note, text box, area), and undo and redo. Below
 * `md` it becomes a full-width bar with the adding tools behind one button, and undo and redo
 * float above it. The active tool's options float above it too (ToolOptions).
 */
import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  Eraser,
  Highlighter,
  Maximize,
  MessageSquarePlus,
  Minus,
  MousePointer2,
  MoveHorizontal,
  PenLine,
  Plus,
  Redo2,
  RotateCcw,
  RotateCw,
  SquareDashed,
  Type,
  Undo2,
  type LucideIcon,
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
import { useMediaQuery } from "../shell/layout";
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
      className="flex shrink-0 items-center gap-0.5 px-0.5 text-sm whitespace-nowrap tabular-nums md:gap-1 md:px-1"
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
        className="pp-page-input h-11 w-7 rounded-md text-center outline-none hover:bg-accent focus:bg-accent focus-visible:ring-2 focus-visible:ring-ring md:h-7 md:w-10"
        value={value}
        onFocus={(e) => {
          setEditing(true);
          e.target.select();
        }}
        onBlur={() => setEditing(false)}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
      />
      <span className="text-muted-foreground">/&nbsp;{pageCount}</span>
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
    "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground";
  return (
    <div className="flex shrink-0 items-center">
      <Tip label={`Zoom out (${keys("Mod+-")})`}>
        {/* Phones pinch to zoom, so the buttons only show from md up. */}
        <Button variant="ghost" size="icon-sm" aria-label="Zoom out" className="hidden md:inline-flex" onClick={() => stage.zoomOut()}>
          <Minus />
        </Button>
      </Tip>
      <Popover open={presetsOpen} onOpenChange={setPresetsOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Zoom and rotation"
            className="pp-bar-zoom flex h-9 items-center justify-center gap-0.5 rounded-md px-1.5 text-sm tabular-nums hover:bg-accent md:h-8 md:min-w-14 md:px-1"
          >
            {Math.round(zoom * 100)}%
            <ChevronDown className="size-3 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" className="w-52 p-1">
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
              <span className="flex size-4 items-center">{on && <Check />}</span>
              <span className="flex-1">{label}</span>
              {k && <span className="text-xs text-muted-foreground">{keys(k)}</span>}
            </button>
          ))}
          <Separator className="my-1" />
          <button type="button" className={row} onClick={() => stage.rotateViewBy(-90)}>
            <RotateCcw /> <span className="flex-1">Rotate left</span>
            <span className="text-xs text-muted-foreground">{keys("Shift+R")}</span>
          </button>
          <button type="button" className={row} onClick={() => stage.rotateViewBy(90)}>
            <RotateCw /> <span className="flex-1">Rotate right</span>
            <span className="text-xs text-muted-foreground">R</span>
          </button>
          {rotation !== 0 && (
            <p className="px-2 pt-1 pb-0.5 text-xs text-muted-foreground">
              Turned {rotation}°. Only your view turns; the PDF doesn't change.
            </p>
          )}
        </PopoverContent>
      </Popover>
      <Tip label={`Zoom in (${keys("Mod+=")})`}>
        <Button variant="ghost" size="icon-sm" aria-label="Zoom in" className="hidden md:inline-flex" onClick={() => stage.zoomIn()}>
          <Plus />
        </Button>
      </Tip>
      {/* One button for the two fits: fit width, or the whole page when already fitting the width. */}
      <Tip label={fittingWidth ? `Fit page (${keys("Mod+0")})` : `Fit width (${keys("Mod+2")})`}>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={fittingWidth ? "Fit page" : "Fit width"}
          className="hidden md:inline-flex"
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
        className={cn(
          "pp-bar-btn relative size-9 md:size-8",
          // A soft tint for the tool in use, rather than a solid block.
          active && "bg-primary/12 text-primary ring-1 ring-primary/25 hover:bg-primary/18 hover:text-primary",
        )}
        onClick={onClick}
      >
        {children}
        {swatch && (
          <span
            aria-hidden
            className="pointer-events-none absolute bottom-[4px] left-1/2 h-[3px] w-3.5 -translate-x-1/2 rounded-full ring-1 ring-black/20 md:bottom-[3px]"
            style={{ background: swatch }}
          />
        )}
      </Button>
    </Tip>
  );
}

interface ToolSpec {
  tool: string;
  label: string;
  /** The short name in the phone's Add menu. */
  name: string;
  Icon: LucideIcon;
  swatch?: string;
}

/** On phones: one button for the adding tools (plus Draw/Eraser on ultra-narrow < 360px screens). */
function AddMenu({
  tools,
  overflowMarkTools = [],
  active,
  use,
}: {
  tools: ToolSpec[];
  overflowMarkTools?: ToolSpec[];
  active: string | null;
  use: (tool: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const all = [...overflowMarkTools, ...tools];
  const current = all.find((t) => t.tool === active);
  const Icon = current?.Icon ?? Plus;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={current ? `${current.name} (add tools)` : "Add a note, text box or area"}
          aria-pressed={!!current}
          className={cn(
            "pp-bar-btn relative size-9 md:size-8",
            current && "bg-primary/12 text-primary ring-1 ring-primary/25",
          )}
        >
          <Icon />
          <ChevronDown aria-hidden className="absolute right-0.5 bottom-0.5 size-2.5! opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-48 p-1">
        {overflowMarkTools.length > 0 && (
          <>
            {overflowMarkTools.map(({ tool, name, Icon: I }) => (
              <button
                key={tool}
                type="button"
                aria-pressed={active === tool}
                className={cn(
                  "flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent [&_svg]:size-4",
                  active === tool && "text-primary",
                )}
                onClick={() => {
                  setOpen(false);
                  use(tool);
                }}
              >
                <I /> {name}
              </button>
            ))}
            <Separator className="my-1" />
          </>
        )}
        {tools.map(({ tool, name, Icon: I }) => (
          <button
            key={tool}
            type="button"
            aria-pressed={active === tool}
            className={cn(
              "flex min-h-11 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-accent [&_svg]:size-4",
              active === tool && "text-primary",
            )}
            onClick={() => {
              setOpen(false);
              use(tool);
            }}
          >
            <I /> {name}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function ToolPalette() {
  const { role, highlightTool, toolOptionsOpen, setToolOptionsOpen } = useViewer();
  const ultraNarrow = useMediaQuery("(max-width: 359.98px)");
  const interaction = useInteraction();
  const active = useInteractionState((s) => s.activeToolId);
  const highlightDefaults = useAnnotationDefaults("highlight") as { color?: string };
  const inkDefaults = useAnnotationDefaults("ink") as { color?: string };
  const noteDefaults = useAnnotationDefaults("note") as { color?: string };
  const areaDefaults = useAnnotationDefaults("square") as { color?: string };
  const textDefaults = useAnnotationDefaults("free-text") as { fontColor?: string };
  if (!canAnnotate(role)) return null;

  const highlighting = active === "highlight" || active === "ink-highlight";
  /** Pick a tool. On the active tool: show or hide its options, or go back to Select. */
  const use = (tool: string, isActive = active === tool) => {
    if (isActive && active && TOOLS_WITH_OPTIONS.has(active)) setToolOptionsOpen(!toolOptionsOpen);
    else if (isActive) interaction.activateTool("pointer");
    else if (interaction.hasTool(tool)) interaction.activateTool(tool);
  };
  const adding: ToolSpec[] = [
    { tool: "note", label: "Comment pin (N)", name: "Comment pin", Icon: MessageSquarePlus, swatch: noteDefaults.color },
    { tool: "free-text", label: "Text box (T)", name: "Text box", Icon: Type, swatch: textDefaults.fontColor },
    { tool: "square", label: "Area (A): box a figure or a passage, also on scans", name: "Area", Icon: SquareDashed, swatch: areaDefaults.color },
  ];
  const overflowMarkTools: ToolSpec[] = ultraNarrow
    ? [
        { tool: "ink", label: "Draw (D)", name: "Draw", Icon: PenLine, swatch: inkDefaults.color },
        { tool: ERASER_TOOL, label: "Eraser (E)", name: "Eraser", Icon: Eraser },
      ]
    : [];

  return (
    <div className="flex shrink-0 items-center gap-0.5 md:gap-1">
      <ToolButton label="Select (V)" active={active === "pointer"} onClick={() => use("pointer")}>
        <MousePointer2 />
      </ToolButton>
      <div role="group" aria-label="Mark" className="flex items-center gap-0.5 md:border-l md:border-border md:pl-1">
        <ToolButton
          label="Highlight (H)"
          active={highlighting}
          swatch={highlightDefaults.color}
          onClick={() => use(highlightTool, highlighting)}
        >
          <Highlighter />
        </ToolButton>
        {!ultraNarrow && (
          <>
            <ToolButton label="Draw (D)" active={active === "ink"} swatch={inkDefaults.color} onClick={() => use("ink")}>
              <PenLine />
            </ToolButton>
            <ToolButton label="Eraser (E)" active={active === ERASER_TOOL} onClick={() => use(ERASER_TOOL)}>
              <Eraser />
            </ToolButton>
          </>
        )}
      </div>
      <div role="group" aria-label="Add" className="hidden items-center gap-0.5 border-l border-border pl-1 md:flex">
        {adding.map(({ tool, label, Icon, swatch }) => (
          <ToolButton key={tool} label={label} active={active === tool} swatch={swatch} onClick={() => use(tool)}>
            <Icon />
          </ToolButton>
        ))}
      </div>
      <div className="md:hidden">
        <AddMenu tools={adding} overflowMarkTools={overflowMarkTools} active={active} use={use} />
      </div>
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
        "flex shrink-0 items-center gap-0.5",
        floating &&
          " pointer-events-auto rounded-full border border-border bg-popover/95 p-0.5 text-popover-foreground shadow-lg backdrop-blur",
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
    <div className="relative max-w-full">
      {editable && (
        // Above the pill (the bar on phones): undo and redo on phones, and the tool's options.
        <div className="pointer-events-none absolute inset-x-0 bottom-full mb-2 flex flex-col items-center gap-2">
          <div className="mr-2 self-end md:hidden">
            <UndoRedo floating />
          </div>
          <ToolOptions />
        </div>
      )}
      <div
        role="toolbar"
        aria-label="Document controls"
        data-guide="viewer-dock"
        className={cn(
          " pointer-events-auto flex max-w-full items-center border-border bg-popover text-popover-foreground md:bg-popover/95 md:backdrop-blur",
          // phone: full-width 48px bar — balanced left/right on narrow phones, centered & symmetrical from 500px up
          "h-12 w-full justify-between gap-1 border-t px-2 pb-[env(safe-area-inset-bottom)]",
          "min-[500px]:justify-center min-[500px]:gap-2",
          // md+: floating pill
          "md:h-auto md:w-auto md:justify-start md:gap-1 md:overflow-x-auto md:rounded-full md:border md:px-2 md:py-1 md:shadow-lg",
        )}
      >
        <div className="flex shrink-0 items-center gap-0.5">
          <PageInput />
          <Separator orientation="vertical" className="mx-0.5 data-[orientation=vertical]:h-4 md:data-[orientation=vertical]:h-5" />
          <ZoomControls />
        </div>
        {editable && (
          <>
            <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-5 min-[500px]:block" />
            <ToolPalette />
            <Separator orientation="vertical" className="hidden data-[orientation=vertical]:h-5 md:block" />
            <div className="hidden md:flex">
              <UndoRedo />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
