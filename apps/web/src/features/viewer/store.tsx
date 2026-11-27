/**
 * Viewer UI state that several parts of the page share: theme, the right panel and its
 * tab, a question handed to the AI tab, the citation flash, which highlighter the Highlight button
 * picks (text or freehand) and whether the active tool's options row is open. Engine state
 * (zoom, page, active tool, annotations) stays in EmbedPDF and is read through its hooks.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Document } from "../../lib/api";
import type { User } from "../../contexts/UserContext";
import type { Role } from "./annotations/sync";

export type PanelTab = "ai" | "chat";
export type Theme = "light" | "dark";
/** The Highlight button's two modes: highlight selected text, or a freehand highlighter pen. */
export type HighlightTool = "highlight" | "ink-highlight";
export type Flash = { pageIndex: number; rect?: { x: number; y: number; width: number; height: number } } | null;

interface ViewerState {
  doc: Document;
  me: User;
  role: Role;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  tab: PanelTab;
  openPanel: (tab: PanelTab) => void;
  panelWidth: number;
  setPanelWidth: (width: number) => void;
  askQuery: string | null;
  askAI: (question: string) => void;
  clearAsk: () => void;
  flash: Flash;
  setFlash: (flash: Flash) => void;
  highlightTool: HighlightTool;
  setHighlightTool: (tool: HighlightTool) => void;
  toolOptionsOpen: boolean;
  setToolOptionsOpen: (open: boolean) => void;
}

const ViewerContext = createContext<ViewerState | null>(null);

function stored<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const value = localStorage.getItem(key);
  return allowed.includes(value as T) ? (value as T) : fallback;
}

export const PANEL_MIN = 320;
export const PANEL_MAX = 720;

export function ViewerProvider({ doc, me, children }: { doc: Document; me: User; children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() =>
    stored("pp-viewer-theme", ["light", "dark"] as const, window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
  );
  // On phones the panel is a sheet over the page, so it starts closed there.
  const [panelOpen, setPanelOpenState] = useState(
    () => localStorage.getItem("pp-viewer-panel-open") === "1" && !window.matchMedia("(max-width: 767.98px)").matches,
  );
  const [tab, setTab] = useState<PanelTab>(() => stored("pp-viewer-tab", ["ai", "chat"] as const, "ai"));
  const [panelWidth, setPanelWidthState] = useState(() => {
    const w = Number(localStorage.getItem("pp-viewer-panel-width"));
    return Number.isFinite(w) && w >= PANEL_MIN && w <= PANEL_MAX ? w : 400;
  });
  const [askQuery, setAskQuery] = useState<string | null>(null);
  const [flash, setFlash] = useState<Flash>(null);
  const [highlightTool, setHighlightToolState] = useState<HighlightTool>(() =>
    stored("pp-viewer-highlighter", ["highlight", "ink-highlight"] as const, "highlight"),
  );
  const [toolOptionsOpen, setToolOptionsOpen] = useState(true);

  // Theme tokens live on :root so dialogs and menus (portals) follow them too.
  useEffect(() => {
    const root = document.documentElement;
    const before = root.getAttribute("data-theme");
    root.setAttribute("data-theme", theme);
    return () => {
      if (before) root.setAttribute("data-theme", before);
      else root.removeAttribute("data-theme");
    };
  }, [theme]);

  const setTheme = useCallback((t: Theme) => {
    localStorage.setItem("pp-viewer-theme", t);
    setThemeState(t);
  }, []);
  const setPanelOpen = useCallback((open: boolean) => {
    localStorage.setItem("pp-viewer-panel-open", open ? "1" : "0");
    setPanelOpenState(open);
  }, []);
  const openPanel = useCallback(
    (t: PanelTab) => {
      localStorage.setItem("pp-viewer-tab", t);
      setTab(t);
      setPanelOpen(true);
    },
    [setPanelOpen],
  );
  const setPanelWidth = useCallback((w: number) => {
    const clamped = Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, w)));
    localStorage.setItem("pp-viewer-panel-width", String(clamped));
    setPanelWidthState(clamped);
  }, []);
  const askAI = useCallback(
    (question: string) => {
      setAskQuery(question);
      openPanel("ai");
    },
    [openPanel],
  );
  const clearAsk = useCallback(() => setAskQuery(null), []);
  const setHighlightTool = useCallback((t: HighlightTool) => {
    localStorage.setItem("pp-viewer-highlighter", t);
    setHighlightToolState(t);
  }, []);

  const role: Role = doc.my_role ?? null;
  const value = useMemo<ViewerState>(
    () => ({
      doc, me, role, theme, setTheme, panelOpen, setPanelOpen, tab, openPanel, panelWidth, setPanelWidth,
      askQuery, askAI, clearAsk, flash, setFlash, highlightTool, setHighlightTool, toolOptionsOpen, setToolOptionsOpen,
    }),
    [
      doc, me, role, theme, setTheme, panelOpen, setPanelOpen, tab, openPanel, panelWidth, setPanelWidth, askQuery, askAI, clearAsk,
      flash, highlightTool, setHighlightTool, toolOptionsOpen,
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
