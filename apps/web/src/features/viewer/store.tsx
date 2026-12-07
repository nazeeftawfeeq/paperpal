/**
 * Viewer UI state that several parts of the page share: theme and focus mode, the left rail
 * and its tab, the right panel and its tab, the command palette and the shortcuts sheet, a
 * passage handed to the AI tab ("Ask" on selected text), the citation flash, which highlighter the Highlight button
 * picks (text or freehand), what the eraser removes (whole drawings or the part it passes over) and
 * whether the active tool's options row is open. Engine state
 * (zoom, page, active tool, annotations, search) stays in EmbedPDF and is read through its hooks.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { JSONContent } from "@tiptap/core";
import type { Document } from "../../lib/api";
import { useTheme } from "../../contexts/ThemeContext";
import { VIEWER_THEME_STORAGE_KEY } from "../../contexts/theme";
import type { User } from "../../contexts/UserContext";
import { emitGuideEvent } from "../guide/GuideContext";
import type { AnnotationRow, Role } from "./annotations/sync";
import { DEFAULT_ERASER_SIZE, ERASER_SIZE_IDS, type EraserSize } from "./annotations/palette";
import { DEFAULT_FILTERS, type AnnotationFilters } from "./panels/annotations/model";
import { annotationQuoteNodeJSON, annotationToQuoteAttrs, type AnnotationQuoteAttrs } from "./panels/notes/quote";
import {
  canDockBothPanels,
  currentViewportWidth,
  initialOpenPanels,
  isOverlayTier,
  PANEL_MAX,
  PANEL_MIN,
  useViewport,
  viewportTierForWidth,
} from "./shell/layout";

/** The right panel's panels, switched from the top-bar PanelSwitcher (shell/panels.tsx lists them). */
const PANEL_TABS = ["ai", "notes", "annotations", "comments"] as const;
export type PanelTab = (typeof PANEL_TABS)[number];
/** A request handed to the AI tab: either pre-filling a quote chip ("Ask") or submitting right away (Explain/Define/Summarise). */
export type AskRequest = {
  quote?: string;
  quotePage?: number;
  query?: string;
  pageNumber?: number;
  submit?: boolean;
};
/** The left sidebar's tabs: page thumbnails, the PDF's outline, and search hits. */
export type RailTab = "thumbnails" | "outline" | "search";
export const THEMES = ["light", "sepia", "dark"] as const;
export type Theme = (typeof THEMES)[number];
/** The Highlight button's two modes: highlight selected text, or a freehand highlighter pen. */
export type HighlightTool = "highlight" | "ink-highlight";
/** The eraser's two modes: remove whole annotations, or cut the part of a stroke it passes over. */
export type EraserMode = "whole" | "part";
export type FlashRect = { x: number; y: number; width: number; height: number };
export type Flash = {
  pageIndex: number;
  /** Single bounding rect in PDF page space (annotations, areas, or fallback). */
  rect?: FlashRect;
  /** Per-visual-line highlight strips in PDF page space (preferred for AI citation jumps). */
  rects?: readonly FlashRect[];
} | null;

interface ViewerState {
  doc: Document;
  me: User;
  role: Role;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** Focus mode: only the pages; the bars come back while the pointer is near them. */
  focusMode: boolean;
  setFocusMode: (on: boolean) => void;
  /** The top bar slid away while reading (shell/AutoHideBar decides). */
  barHidden: boolean;
  setBarHidden: (hidden: boolean) => void;
  railOpen: boolean;
  setRailOpen: (open: boolean) => void;
  railTab: RailTab;
  openRail: (tab: RailTab) => void;
  /** Each ask for the search box (Ctrl+F, the palette) is a new object, so the box takes focus. */
  searchRequest: { query?: string } | null;
  focusSearch: (query?: string) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  tab: PanelTab;
  openPanel: (tab: PanelTab) => void;
  panelWidth: number;
  setPanelWidth: (width: number) => void;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (open: boolean) => void;
  askRequest: AskRequest | null;
  /** Open the AI tab with `quote` (and optional 1-based `quotePage`) as the passage the next question is about. */
  askAI: (quote: string, quotePage?: number) => void;
  /** Open the AI tab and immediately run an AI action (Explain, Define, Summarise this page). */
  runAIAction: (action: { query: string; quote?: string; quotePage?: number; pageNumber?: number }) => void;
  clearAsk: () => void;
  flash: Flash;
  setFlash: (flash: Flash) => void;
  highlightTool: HighlightTool;
  setHighlightTool: (tool: HighlightTool) => void;
  eraserMode: EraserMode;
  setEraserMode: (mode: EraserMode) => void;
  eraserSize: EraserSize;
  setEraserSize: (size: EraserSize) => void;
  toolOptionsOpen: boolean;
  setToolOptionsOpen: (open: boolean) => void;
  /** The annotation currently highlighted in the log (clicked, jumped with [/], or selected on the page). */
  activeAnnotationId: string | null;
  setActiveAnnotationId: (id: string | null) => void;
  /** Filters and sort for the Annotations log (kept across panel switches, also shared with [/]). */
  annotationFilters: AnnotationFilters;
  setAnnotationFilters: Dispatch<SetStateAction<AnnotationFilters>>;
  resetAnnotationFilters: () => void;
  /** Tiptap block nodes queued to be appended into the Notes panel once it mounts and loads. */
  pendingNoteNodes: readonly JSONContent[];
  /** Open Notes and append one or more annotations as quote blocks that link back to their pages. */
  addToNotebook: (rows: AnnotationRow | readonly AnnotationRow[]) => void;
  /** Open Notes and append already-serialised quote attributes (e.g. from drag-and-drop). */
  addQuoteToNotebook: (quotes: AnnotationQuoteAttrs | readonly AnnotationQuoteAttrs[]) => void;
  /** Open Notes and append arbitrary Tiptap blocks (e.g. a saved AI answer with citations). */
  addNoteNodes: (nodes: readonly JSONContent[]) => void;
  clearNoteInserts: () => void;
  /** Annotation `nm` whose comment box should take focus as soon as its popover opens (e.g. "Highlight and comment"). */
  focusCommentNm: string | null;
  requestFocusComment: (nm: string) => void;
  clearFocusComment: () => void;
  /** Annotation `client_id` targeted for discussion in the Comments panel (auto-focuses its reply input). */
  focusedThreadId: string | null;
  openCommentThread: (clientId: string) => void;
  clearFocusedThread: () => void;
}

const ViewerContext = createContext<ViewerState | null>(null);

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const value = localStorage.getItem(key);
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export function ViewerProvider({ doc, me, children }: { doc: Document; me: User; children: ReactNode }) {
  const viewport = useViewport();
  const { theme: appTheme, preference: appPreference, setTheme: setAppTheme, setViewerOverride } = useTheme();
  const [sepia, setSepia] = useState<boolean>(() => localStorage.getItem(VIEWER_THEME_STORAGE_KEY) === "sepia");
  const theme: Theme = sepia ? "sepia" : appTheme;
  const [focusMode, setFocusModeState] = useState(false);
  const setFocusMode = useCallback((on: boolean) => {
    setFocusModeState(on);
    if (on) emitGuideEvent("focus-mode-entered");
  }, []);
  const [barHidden, setBarHidden] = useState(false);
  // Resolve initial open panels from stored desktop state without auto-opening overlays or both panels below 1200 px.
  const [initialPanels] = useState(() =>
    initialOpenPanels({
      tier: viewportTierForWidth(currentViewportWidth()),
      storedRailOpen: localStorage.getItem("pp-viewer-rail-open") === "1",
      storedPanelOpen: localStorage.getItem("pp-viewer-panel-open") === "1",
    }),
  );
  const [railOpen, setRailOpenState] = useState(initialPanels.railOpen);
  const [railTab, setRailTab] = useState<RailTab>(() => stored("pp-viewer-rail-tab", ["thumbnails", "outline", "search"] as const, "thumbnails"));
  const [searchRequest, setSearchRequest] = useState<{ query?: string } | null>(null);
  const [panelOpen, setPanelOpenState] = useState(initialPanels.panelOpen);
  const [tab, setTab] = useState<PanelTab>(() => stored("pp-viewer-tab", PANEL_TABS, "ai"));
  const [panelWidth, setPanelWidthState] = useState(() => {
    const w = Number(localStorage.getItem("pp-viewer-panel-width"));
    return Number.isFinite(w) && w >= PANEL_MIN && w <= PANEL_MAX ? w : 400;
  });
  const [paletteOpen, setPaletteOpenState] = useState(false);
  const [shortcutsOpen, setShortcutsOpenState] = useState(false);
  const setPaletteOpen = useCallback((open: boolean) => {
    setPaletteOpenState(open);
    if (open) emitGuideEvent("offscript-action", { source: "palette" });
  }, []);
  const setShortcutsOpen = useCallback((open: boolean) => {
    setShortcutsOpenState(open);
    if (open) emitGuideEvent("offscript-action", { source: "shortcuts" });
  }, []);
  const [askRequest, setAskRequest] = useState<AskRequest | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [highlightTool, setHighlightToolState] = useState<HighlightTool>(() =>
    stored("pp-viewer-highlighter", ["highlight", "ink-highlight"] as const, "highlight"),
  );
  const [eraserMode, setEraserModeState] = useState<EraserMode>(() => stored("pp-viewer-eraser", ["whole", "part"] as const, "whole"));
  const [eraserSize, setEraserSizeState] = useState<EraserSize>(() =>
    stored("pp-viewer-eraser-size", ERASER_SIZE_IDS, DEFAULT_ERASER_SIZE),
  );
  const [toolOptionsOpen, setToolOptionsOpen] = useState(true);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);
  const [annotationFilters, setAnnotationFilters] = useState<AnnotationFilters>(DEFAULT_FILTERS);
  const resetAnnotationFilters = useCallback(() => setAnnotationFilters(DEFAULT_FILTERS), []);
  const [pendingNoteNodes, setPendingNoteNodes] = useState<readonly JSONContent[]>([]);
  const [focusCommentNm, setFocusCommentNm] = useState<string | null>(null);
  const [focusedThreadId, setFocusedThreadId] = useState<string | null>(null);

  // When resizing below wide desktop while both panels are open, collapse the left sidebar so
  // tablet/split-screen views never dock or overlay two panels at once.
  useEffect(() => {
    if (!viewport.canDockBoth && railOpen && panelOpen) {
      setRailOpenState(false);
    }
  }, [viewport.canDockBoth, railOpen, panelOpen]);

  // Sepia is a Viewer-only reading theme: apply it through ThemeProvider while mounted and
  // clear the override when leaving the viewer so Library/Login stay on the global Light/Dark theme.
  useEffect(() => {
    setViewerOverride(sepia ? "sepia" : null);
    return () => setViewerOverride(null);
  }, [sepia, setViewerOverride]);

  const setTheme = useCallback(
    (t: Theme) => {
      emitGuideEvent("theme-changed", { theme: t });
      if (t === "sepia") {
        localStorage.setItem(VIEWER_THEME_STORAGE_KEY, t);
        setSepia(true);
      } else {
        setSepia(false);
        // Exiting Sepia back to the resolved system theme keeps global preference on "system"
        // instead of pinning pp-theme to an explicit light/dark override.
        if (appPreference === "system" && t === appTheme) {
          localStorage.removeItem(VIEWER_THEME_STORAGE_KEY);
        } else {
          localStorage.setItem(VIEWER_THEME_STORAGE_KEY, t);
          setAppTheme(t);
        }
      }
    },
    [appPreference, appTheme, setAppTheme],
  );
  const setRailOpen = useCallback((open: boolean) => {
    const tier = viewportTierForWidth(currentViewportWidth());
    if (!isOverlayTier(tier)) localStorage.setItem("pp-viewer-rail-open", open ? "1" : "0");
    setRailOpenState(open);
    // Below wide desktop, only one panel (docked or overlay) is open at a time.
    if (open && !canDockBothPanels(tier)) setPanelOpenState(false);
  }, []);
  const openRail = useCallback(
    (t: RailTab) => {
      localStorage.setItem("pp-viewer-rail-tab", t);
      emitGuideEvent("offscript-action", { source: "rail" });
      setRailTab(t);
      setRailOpen(true);
      setFocusModeState(false);
    },
    [setRailOpen],
  );
  const focusSearch = useCallback(
    (query?: string) => {
      openRail("search");
      setSearchRequest({ query });
    },
    [openRail],
  );
  const setPanelOpen = useCallback((open: boolean) => {
    const tier = viewportTierForWidth(currentViewportWidth());
    if (!isOverlayTier(tier)) localStorage.setItem("pp-viewer-panel-open", open ? "1" : "0");
    setPanelOpenState(open);
    if (open && !canDockBothPanels(tier)) setRailOpenState(false);
  }, []);
  const openPanel = useCallback(
    (t: PanelTab) => {
      localStorage.setItem("pp-viewer-tab", t);
      emitGuideEvent("panel-switched", { tab: t });
      setTab(t);
      setPanelOpen(true);
      setFocusModeState(false);
    },
    [setPanelOpen],
  );
  const setPanelWidth = useCallback((w: number) => {
    const clamped = Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));
    localStorage.setItem("pp-viewer-panel-width", String(clamped));
    setPanelWidthState(clamped);
  }, []);
  const askAI = useCallback(
    (quote: string, quotePage?: number) => {
      setAskRequest({ quote, quotePage });
      openPanel("ai");
    },
    [openPanel],
  );
  const runAIAction = useCallback(
    (action: { query: string; quote?: string; quotePage?: number; pageNumber?: number }) => {
      setAskRequest({ ...action, submit: true });
      openPanel("ai");
    },
    [openPanel],
  );
  const clearAsk = useCallback(() => setAskRequest(null), []);
  const addNoteNodes = useCallback(
    (nodes: readonly JSONContent[]) => {
      if (!nodes.length) return;
      setPendingNoteNodes((prev) => [...prev, ...nodes]);
      openPanel("notes");
    },
    [openPanel],
  );
  const addQuoteToNotebook = useCallback(
    (quotes: AnnotationQuoteAttrs | readonly AnnotationQuoteAttrs[]) => {
      const list = Array.isArray(quotes) ? quotes : [quotes];
      if (!list.length) return;
      addNoteNodes(list.map(annotationQuoteNodeJSON));
    },
    [addNoteNodes],
  );
  const addToNotebook = useCallback(
    (rows: AnnotationRow | readonly AnnotationRow[]) => {
      const list = Array.isArray(rows) ? rows : [rows];
      if (!list.length) return;
      addQuoteToNotebook(list.map(annotationToQuoteAttrs));
    },
    [addQuoteToNotebook],
  );
  const clearNoteInserts = useCallback(() => setPendingNoteNodes([]), []);
  const requestFocusComment = useCallback((nm: string) => setFocusCommentNm(nm), []);
  const clearFocusComment = useCallback(() => setFocusCommentNm(null), []);
  const openCommentThread = useCallback(
    (clientId: string) => {
      setActiveAnnotationId(clientId);
      setFocusedThreadId(clientId);
      openPanel("comments");
    },
    [openPanel],
  );
  const clearFocusedThread = useCallback(() => setFocusedThreadId(null), []);
  const setHighlightTool = useCallback((t: HighlightTool) => {
    localStorage.setItem("pp-viewer-highlighter", t);
    setHighlightToolState(t);
  }, []);

  const setEraserMode = useCallback((m: EraserMode) => {
    localStorage.setItem("pp-viewer-eraser", m);
    setEraserModeState(m);
  }, []);

  const setEraserSize = useCallback((s: EraserSize) => {
    localStorage.setItem("pp-viewer-eraser-size", s);
    setEraserSizeState(s);
  }, []);

  const role: Role = doc.my_role ?? null;
  const value = useMemo<ViewerState>(
    () => ({
      doc, me, role, theme, setTheme, focusMode, setFocusMode, barHidden, setBarHidden, railOpen, setRailOpen, railTab, openRail, searchRequest, focusSearch,
      panelOpen, setPanelOpen, tab, openPanel, panelWidth, setPanelWidth, paletteOpen, setPaletteOpen, shortcutsOpen,
      setShortcutsOpen, askRequest, askAI, runAIAction, clearAsk, flash, setFlash, highlightTool, setHighlightTool, eraserMode, setEraserMode,
      eraserSize, setEraserSize, toolOptionsOpen, setToolOptionsOpen, activeAnnotationId, setActiveAnnotationId, annotationFilters, setAnnotationFilters,
      resetAnnotationFilters, pendingNoteNodes, addToNotebook, addQuoteToNotebook, addNoteNodes, clearNoteInserts,
      focusCommentNm, requestFocusComment, clearFocusComment, focusedThreadId, openCommentThread, clearFocusedThread,
    }),
    [
      doc, me, role, theme, setTheme, focusMode, setFocusMode, barHidden, railOpen, setRailOpen, railTab, openRail, searchRequest, focusSearch, panelOpen,
      setPanelOpen, tab, openPanel, panelWidth, setPanelWidth, paletteOpen, setPaletteOpen, shortcutsOpen, setShortcutsOpen, askRequest, askAI, runAIAction, clearAsk, flash,
      highlightTool, setHighlightTool, eraserMode, setEraserMode, eraserSize, setEraserSize, toolOptionsOpen, activeAnnotationId, annotationFilters,
      resetAnnotationFilters, pendingNoteNodes, addToNotebook, addQuoteToNotebook, addNoteNodes, clearNoteInserts,
      focusCommentNm, requestFocusComment, clearFocusComment, focusedThreadId, openCommentThread, clearFocusedThread,
    ],
  );
  return <ViewerContext.Provider value={value}>{children}</ViewerContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useViewer(): ViewerState {
  const ctx = useContext(ViewerContext);
  if (!ctx) throw new Error("useViewer() outside <ViewerProvider>");
  return ctx;
}
