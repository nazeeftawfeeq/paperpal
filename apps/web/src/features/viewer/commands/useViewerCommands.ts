/**
 * Every viewer action with a name, in one list: the keyboard shortcuts, the command palette
 * (Ctrl+K) and the shortcuts sheet (?) all read it, so a shortcut shown anywhere is the one that
 * works. A command runs against the engine (EmbedPDF's stage, search, tools, history) and the
 * viewer store.
 */
import { useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpToLine,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eraser,
  FileOutput,
  BookOpen,
  Hash,
  Highlighter,
  Keyboard,
  LayoutList,
  GalleryVerticalEnd,
  TableOfContents,
  Maximize,
  MessageCircle,
  MessageSquarePlus,
  Minus,
  Moon,
  MousePointer2,
  NotebookPen,
  Palette,
  MoveHorizontal,
  PanelLeft,
  PanelRight,
  PenLine,
  Plus,
  TextQuote,
  Redo2,
  RotateCcw,
  RotateCw,
  Scan,
  Search,
  Share2,
  SquareDashed,
  Sun,
  SunMedium,
  Trash2,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useStage, useStageState } from "@embedpdf/react/stage";
import { useSearch, useSearchState } from "@embedpdf/react/search";
import { useInteraction } from "@embedpdf/react/interaction";
import { useSelection } from "@embedpdf/react/selection";
import { useAnnotation, useAnnotationState } from "@embedpdf/react/annotation";
import { useOptionalCapability } from "@embedpdf/react/runtime";
import { HistoryToken, useHistoryState } from "@embedpdf/react/history";

import { useViewer, type Theme } from "../store";
import { useOptionalGuide } from "../../guide/GuideContext";
import { stageScrollBehavior } from "../shell/a11y";
import { isOverlayViewport } from "../shell/layout";
import { canAnnotate } from "../annotations/sync";
import { ERASER_TOOL } from "../annotations/eraserGeometry";
import { useColorMeanings } from "../annotations/ColorMeanings";
import { useAnnotationRows } from "../annotations/useAnnotationSync";
import { filterAnnotations, stepAnnotation } from "../panels/annotations/model";
import { useJumpToAnnotation } from "../panels/annotations/useJumpToAnnotation";
import { buildSummarisePageAction } from "../panels/ai/actions";
import { resolveViewerBackUrl } from "../navigation/viewerRoute";

export type CommandGroup = "Navigate" | "Zoom & view" | "Search" | "Tools" | "Panels" | "Appearance" | "Document";
export const COMMAND_GROUPS: CommandGroup[] = ["Navigate", "Zoom & view", "Search", "Tools", "Panels", "Appearance", "Document"];

export interface ViewerCommand {
  id: string;
  label: string;
  group: CommandGroup;
  icon?: LucideIcon;
  /** Shortcuts (see keys.ts); the first is the one shown. */
  keys?: string[];
  run: () => void;
  /** Off: the palette greys it out and its keys do nothing. Default on. */
  enabled?: boolean;
  /** Listed in the shortcuts sheet only (scrolling keys): not worth a palette row. */
  paletteHidden?: boolean;
  /** Extra words the palette matches. */
  keywords?: string[];
  /** Its keys work while typing in a text field (Ctrl+K, Ctrl+F). */
  whileTyping?: boolean;
  /** Its keys work while held down (scrolling, zoom). */
  repeat?: boolean;
}

export interface DocumentActions {
  onShare: () => void;
  onCite: () => void;
  onExport: () => void;
}

const THEME_ICONS: Record<Theme, LucideIcon> = { light: Sun, sepia: SunMedium, dark: Moon };
const SCROLL_STEP = 60;

export function useViewerCommands({ onShare, onCite, onExport }: DocumentActions): ViewerCommand[] {
  const stage = useStage();
  const search = useSearch();
  const interaction = useInteraction();
  const selection = useSelection();
  const annotation = useAnnotation();
  const history = useOptionalCapability(HistoryToken);
  const navigate = useNavigate();
  const location = useLocation();
  const guide = useOptionalGuide();
  const viewer = useViewer();
  const { doc, role, theme, setTheme, focusMode, setFocusMode, railOpen, railTab, openRail, setRailOpen, focusSearch } = viewer;
  const { panelOpen, tab, openPanel, setPanelOpen, setPaletteOpen, setShortcutsOpen, highlightTool, activeAnnotationId, annotationFilters, runAIAction } = viewer;
  const canUndo = useHistoryState((s) => s.canUndo);
  const canRedo = useHistoryState((s) => s.canRedo);
  const hitCount = useSearchState((s) => s.hitCount);
  const pageCount = useStageState((s) => s.pageCount);
  const editable = canAnnotate(role);
  const { meaningOf, openEditor: openColorMeanings } = useColorMeanings();
  const sync = useAnnotationRows();
  const jumpToAnnotation = useJumpToAnnotation();
  const selected = useAnnotationState((s) => s.selected);
  // The one selected annotation, when the user may delete it.
  const deletable = selected.length === 1 && sync.canDelete(selected[0]) ? selected[0] : null;
  // When the Annotations panel is open, `[` / `]` step through its filtered & sorted list;
  // otherwise through every annotation in reading order.
  const stepList = useMemo(
    () => (panelOpen && tab === "annotations" ? filterAnnotations(sync.rows, annotationFilters, meaningOf) : sync.rows),
    [panelOpen, tab, sync.rows, annotationFilters, meaningOf],
  );

  return useMemo<ViewerCommand[]>(() => {
    const page = (delta: number) => () =>
      stage.scrollBy({ top: delta * stage.getViewportSize().height * 0.9, behavior: stageScrollBehavior() });
    const tool = (id: string) => () => {
      if (interaction.hasTool(id)) interaction.activateTool(id);
    };
    const toggleRail = (t: typeof railTab) => () => (railOpen && railTab === t ? setRailOpen(false) : openRail(t));
    const togglePanel = (t: typeof tab) => () => (panelOpen && tab === t ? setPanelOpen(false) : openPanel(t));
    const back = resolveViewerBackUrl({ folder: doc.folder, my_role: doc.my_role }, location.state);
    const stepAnn = (dir: 1 | -1) => () => {
      const currentId = (selected.length === 1 ? selected[0].nm : null) ?? activeAnnotationId;
      const target = stepAnnotation(stepList, currentId, stage.getCurrentPageIndex(), dir);
      if (target) jumpToAnnotation(target);
    };

    const list: ViewerCommand[] = [
      // Navigate
      { id: "page:next", label: "Next page", group: "Navigate", icon: ChevronRight, keys: ["ArrowRight", "J"], run: () => stage.nextPage(), repeat: true },
      { id: "page:previous", label: "Previous page", group: "Navigate", icon: ChevronLeft, keys: ["ArrowLeft", "K"], run: () => stage.previousPage(), repeat: true },
      { id: "page:first", label: "First page", group: "Navigate", icon: ArrowUpToLine, keys: ["Home"], run: () => stage.goToFirstPage() },
      { id: "page:last", label: "Last page", group: "Navigate", icon: ArrowDownToLine, keys: ["End"], run: () => stage.goToLastPage() },
      {
        id: "page:go",
        label: "Go to page…",
        group: "Navigate",
        icon: Hash,
        keys: ["Mod+Alt+G"],
        keywords: ["jump", "number"],
        // The page number box in the pill (the bar on phones).
        run: () => document.querySelector<HTMLInputElement>('input[aria-label="Page number"]')?.focus(),
      },
      { id: "annotation:previous", label: "Previous annotation", group: "Navigate", icon: ChevronLeft, keys: ["["], run: stepAnn(-1), enabled: stepList.length > 0, keywords: ["highlights", "notes", "jump"] },
      { id: "annotation:next", label: "Next annotation", group: "Navigate", icon: ChevronRight, keys: ["]"], run: stepAnn(1), enabled: stepList.length > 0, keywords: ["highlights", "notes", "jump"] },
      { id: "scroll:down", label: "Scroll down", group: "Navigate", keys: ["ArrowDown"], run: () => stage.scrollBy({ top: SCROLL_STEP }), paletteHidden: true, repeat: true },
      { id: "scroll:up", label: "Scroll up", group: "Navigate", keys: ["ArrowUp"], run: () => stage.scrollBy({ top: -SCROLL_STEP }), paletteHidden: true, repeat: true },
      { id: "scroll:page-down", label: "Down one screen", group: "Navigate", keys: ["PageDown", "Space"], run: page(1), paletteHidden: true, repeat: true },
      { id: "scroll:page-up", label: "Up one screen", group: "Navigate", keys: ["PageUp", "Shift+Space"], run: page(-1), paletteHidden: true, repeat: true },

      // Zoom & view
      { id: "zoom:in", label: "Zoom in", group: "Zoom & view", icon: Plus, keys: ["Mod+=", "Mod+Plus", "Plus", "="], run: () => stage.zoomIn(), repeat: true },
      { id: "zoom:out", label: "Zoom out", group: "Zoom & view", icon: Minus, keys: ["Mod+-", "-"], run: () => stage.zoomOut(), repeat: true },
      { id: "zoom:fit-page", label: "Fit page", group: "Zoom & view", icon: Maximize, keys: ["Mod+0"], run: () => stage.fitPage(), keywords: ["whole page"] },
      { id: "zoom:actual", label: "Actual size (100%)", group: "Zoom & view", icon: Scan, keys: ["Mod+1"], run: () => stage.zoomTo(1), keywords: ["100", "reset"] },
      { id: "zoom:fit-width", label: "Fit width", group: "Zoom & view", icon: MoveHorizontal, keys: ["Mod+2"], run: () => stage.fitWidth() },
      { id: "view:rotate-cw", label: "Rotate clockwise", group: "Zoom & view", icon: RotateCw, keys: ["R"], run: () => stage.rotateViewBy(90), keywords: ["turn"] },
      { id: "view:rotate-ccw", label: "Rotate counter-clockwise", group: "Zoom & view", icon: RotateCcw, keys: ["Shift+R"], run: () => stage.rotateViewBy(-90), keywords: ["turn", "anticlockwise"] },

      // Search
      { id: "search:open", label: "Search in document", group: "Search", icon: Search, keys: ["Mod+F", "/"], run: focusSearch, whileTyping: true, keywords: ["find"] },
      { id: "search:next", label: "Next match", group: "Search", icon: ChevronRight, keys: ["F3", "Mod+G"], run: () => search.nextHit(), enabled: hitCount > 0, whileTyping: true },
      { id: "search:previous", label: "Previous match", group: "Search", icon: ChevronLeft, keys: ["Shift+F3", "Mod+Shift+G"], run: () => search.previousHit(), enabled: hitCount > 0, whileTyping: true },

      // Panels
      { id: "rail:thumbnails", label: "Page thumbnails", group: "Panels", icon: GalleryVerticalEnd, keys: ["Alt+1"], run: toggleRail("thumbnails"), whileTyping: true, keywords: ["pages", "sidebar"] },
      { id: "rail:outline", label: "Contents (outline)", group: "Panels", icon: TableOfContents, keys: ["Alt+2"], run: toggleRail("outline"), whileTyping: true, keywords: ["bookmarks", "toc", "table of contents"] },
      { id: "rail:toggle", label: railOpen ? "Hide the left sidebar" : "Show the left sidebar", group: "Panels", icon: PanelLeft, run: () => setRailOpen(!railOpen) },
      { id: "panel:ai", label: "Ask PaperPal (AI)", group: "Panels", icon: Sparkles, keys: ["Alt+A"], run: togglePanel("ai"), keywords: ["assistant", "question", "chat"] },
      {
        id: "ai:summarise-page",
        label: "Summarise this page",
        group: "Panels",
        icon: Sparkles,
        run: () => runAIAction(buildSummarisePageAction(stage.getCurrentPageIndex() + 1)),
        enabled: pageCount > 0 && (!doc.processing_status || doc.processing_status === "completed"),
        keywords: ["ai", "summary", "summarize", "page", "explain"],
      },
      { id: "panel:notes", label: "Notes (notebook)", group: "Panels", icon: NotebookPen, keys: ["Alt+N"], run: togglePanel("notes"), keywords: ["notebook", "write", "notes", "markdown"] },
      { id: "panel:annotations", label: "Annotations", group: "Panels", icon: LayoutList, keys: ["Alt+L"], run: togglePanel("annotations"), keywords: ["highlights", "notes", "log", "list"] },
      { id: "panel:comments", label: "Comments", group: "Panels", icon: MessageCircle, keys: ["Alt+C"], run: togglePanel("comments"), keywords: ["discussion", "replies", "threads", "resolved"] },
      { id: "panel:toggle", label: panelOpen ? "Hide the right panel" : "Show the right panel", group: "Panels", icon: PanelRight, run: () => setPanelOpen(!panelOpen) },
      { id: "help:palette", label: "Command palette", group: "Panels", icon: Search, keys: ["Mod+K"], run: () => setPaletteOpen(true), whileTyping: true, paletteHidden: true },
      { id: "help:shortcuts", label: "Keyboard shortcuts", group: "Panels", icon: Keyboard, keys: ["?"], run: () => setShortcutsOpen(true), keywords: ["help", "keys"] },
      { id: "help:guide", label: "Start viewer guide", group: "Panels", icon: Compass, run: () => guide?.startGuide("viewer"), keywords: ["tour", "walkthrough", "help", "onboarding", "guide"] },

      // Appearance
      ...(["light", "sepia", "dark"] as const).map<ViewerCommand>((t) => ({
        id: `theme:${t}`,
        label: `${t[0].toUpperCase()}${t.slice(1)} theme`,
        group: "Appearance",
        icon: THEME_ICONS[t],
        run: () => setTheme(t),
        enabled: theme !== t,
        keywords: ["theme", "colour", "color", "mode"],
      })),
      { id: "view:focus", label: focusMode ? "Leave focus mode" : "Focus mode", group: "Appearance", icon: BookOpen, keys: ["F"], run: () => setFocusMode(!focusMode), keywords: ["distraction", "zen", "fullscreen", "reading"] },
      { id: "annotations:colors", label: "Colour meanings…", group: "Appearance", icon: Palette, run: openColorMeanings, keywords: ["color", "highlight", "labels", "rename", "important"] },

      // Document
      { id: "doc:back", label: "Back to library", group: "Document", icon: ArrowLeft, run: () => navigate(back) },
      { id: "doc:share", label: role === "owner" ? "Share…" : "Shared with you…", group: "Document", icon: Share2, run: onShare, keywords: ["access", "people"] },
      { id: "doc:cite", label: "Cite…", group: "Document", icon: TextQuote, run: onCite, keywords: ["citation", "bibtex", "reference"] },
      { id: "doc:export", label: "Export PDF…", group: "Document", icon: FileOutput, run: onExport, keywords: ["download", "annotations"] },
    ];

    if (editable) {
      list.push(
        { id: "tool:select", label: "Select", group: "Tools", icon: MousePointer2, keys: ["V"], run: tool("pointer") },
        { id: "tool:highlight", label: "Highlight", group: "Tools", icon: Highlighter, keys: ["H"], run: tool(highlightTool), keywords: ["marker"] },
        { id: "tool:note", label: "Comment pin", group: "Tools", icon: MessageSquarePlus, keys: ["N"], run: tool("note"), keywords: ["note", "sticky", "pin", "comment"] },
        { id: "tool:draw", label: "Draw", group: "Tools", icon: PenLine, keys: ["D"], run: tool("ink"), keywords: ["pen", "ink"] },
        { id: "tool:eraser", label: "Eraser", group: "Tools", icon: Eraser, keys: ["E"], run: tool(ERASER_TOOL), keywords: ["delete", "remove"] },
        { id: "tool:text", label: "Text box", group: "Tools", icon: Type, keys: ["T"], run: tool("free-text"), keywords: ["type", "free text", "write"] },
        { id: "tool:area", label: "Area", group: "Tools", icon: SquareDashed, keys: ["A"], run: tool("square"), keywords: ["rectangle", "box", "figure", "image", "scan"] },
        {
          id: "annotation:delete",
          label: "Delete the selected annotation",
          group: "Tools",
          icon: Trash2,
          keys: ["Delete", "Backspace"],
          run: () => deletable && void sync.remove(deletable),
          enabled: !!deletable,
        },
        { id: "history:undo", label: "Undo", group: "Tools", icon: Undo2, keys: ["Mod+Z"], run: () => history?.undo(), enabled: canUndo },
        { id: "history:redo", label: "Redo", group: "Tools", icon: Redo2, keys: ["Mod+Shift+Z", "Ctrl+Y"], run: () => history?.redo(), enabled: canRedo },
      );
    }

    // Escape works everywhere outside a dialog: leave focus mode, dismiss overlay drawers/sheets,
    // or drop the active tool and selection.
    list.push({
      id: "escape",
      label: "Leave focus mode, or back to Select",
      group: "Tools",
      keys: ["Escape"],
      paletteHidden: true,
      run: () => {
        if (focusMode) {
          setFocusMode(false);
          return;
        }
        if (isOverlayViewport() && (railOpen || panelOpen)) {
          if (railOpen) setRailOpen(false);
          if (panelOpen) setPanelOpen(false);
          return;
        }
        interaction.activateTool("pointer");
        annotation.selection.clear();
        if (selection.hasSelection()) selection.clear();
      },
    });

    // Nothing to page through without pages.
    if (pageCount === 0) return list.map((c) => (c.group === "Navigate" ? { ...c, enabled: false } : c));
    return list;
  }, [
    stage, search, interaction, selection, annotation, history, navigate, location.state, guide, doc.folder, doc.my_role, doc.processing_status, theme, setTheme, focusMode, setFocusMode,
    railOpen, railTab, openRail, setRailOpen, focusSearch, panelOpen, tab, openPanel, setPanelOpen, setPaletteOpen, setShortcutsOpen,
    highlightTool, canUndo, canRedo, hitCount, pageCount, editable, role, onShare, onCite, onExport, openColorMeanings, sync, deletable,
    selected, activeAnnotationId, stepList, jumpToAnnotation, runAIAction,
  ]);
}
