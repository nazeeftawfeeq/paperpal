/**
 * The right panel's panels, in rail order. The right icon rail (RightRail), the panel's header
 * (RightPanel), the phone sheet's tabs and the palette's panel commands all read this list, so a
 * new panel is one entry here plus its component. Later phases add theirs: Annotations (Phase 4),
 * Notes (Phase 5) and Comments (Phase 7, which removes Chat). See specs/viewer.md §3.
 */
import type { ReactNode } from "react";
import { LayoutList, MessageCircle, Sparkles, type LucideIcon } from "lucide-react";

import type { PanelTab } from "../store";
import { AIPanel } from "../panels/ai/AIPanel";
import { AnnotationsPanel } from "../panels/annotations/AnnotationsPanel";
import { ChatPanel } from "../panels/chat/ChatPanel";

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
  { id: "annotations", label: "Annotations", short: "Annotations", icon: LayoutList, keys: "Alt+L", render: () => <AnnotationsPanel /> },
  { id: "chat", label: "Chat with collaborators", short: "Chat", icon: MessageCircle, render: () => <ChatPanel /> },
];

export const panelDef = (id: PanelTab): PanelDef => PANELS.find((p) => p.id === id) ?? PANELS[0];
