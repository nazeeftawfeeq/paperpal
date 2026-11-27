/**
 * The right panel's panels, in rail order. The right icon rail (RightRail), the panel's header
 * (RightPanel), the phone sheet's tabs and the palette's panel commands all read this list, so a
 * new panel is one entry here plus its component. Later phases add theirs: Annotations (Phase 4),
 * Notes (Phase 5) and Comments (Phase 7, which removes Chat). See specs/viewer.md §3.
 */
import { lazy, Suspense, type ReactNode } from "react";
import { LayoutList, MessageCircle, NotebookPen, Sparkles, type LucideIcon } from "lucide-react";

import type { PanelTab } from "../store";
import { AIPanel } from "../panels/ai/AIPanel";
import { AnnotationsPanel } from "../panels/annotations/AnnotationsPanel";
import { CommentsPanel } from "../panels/comments/CommentsPanel";

// Lazy-loaded so Tiptap / ProseMirror stay out of the viewer's initial chunk until Notes opens.
const NotesPanel = lazy(() => import("../panels/notes/NotesPanel").then((m) => ({ default: m.NotesPanel })));

const notesFallback = (
  <div className="tw:space-y-3 tw:p-4" aria-busy aria-label="Loading notebook">
    <div className="pp-shimmer tw:h-4 tw:w-1/2 tw:rounded" />
    <div className="pp-shimmer tw:h-3 tw:w-full tw:rounded" />
    <div className="pp-shimmer tw:h-3 tw:w-5/6 tw:rounded" />
  </div>
);

export interface PanelDef {
  id: PanelTab;
  /** The rail's tooltip and the panel's heading. */
  label: string;
  /** The phone sheet's tab. */
  short: string;
  icon: LucideIcon;
  /** The shortcut that toggles it (see commands/keys.ts), if any. */
  keys?: string;
  render: () => ReactNode;
}

export const PANELS: PanelDef[] = [
  { id: "ai", label: "Ask PaperPal", short: "AI", icon: Sparkles, keys: "Alt+A", render: () => <AIPanel /> },
  {
    id: "notes",
    label: "Notes",
    short: "Notes",
    icon: NotebookPen,
    keys: "Alt+N",
    render: () => (
      <Suspense fallback={notesFallback}>
        <NotesPanel />
      </Suspense>
    ),
  },
  { id: "annotations", label: "Annotations", short: "Annotations", icon: LayoutList, keys: "Alt+L", render: () => <AnnotationsPanel /> },
  { id: "comments", label: "Comments", short: "Comments", icon: MessageCircle, keys: "Alt+C", render: () => <CommentsPanel /> },
];

export const panelDef = (id: PanelTab): PanelDef => PANELS.find((p) => p.id === id) ?? PANELS[0];
