import { useEffect } from "react";
import { useInteraction } from "@embedpdf/react/interaction";
import { useAnnotation } from "@embedpdf/react/annotation";
import { useHistory } from "@embedpdf/react/history";
import { useViewer } from "../store";
import { canAnnotate } from "./sync";
import { ERASER_TOOL } from "./eraserGeometry";

const TOOL_KEYS: Record<string, string> = { v: "pointer", h: "highlight", n: "note", d: "ink", e: ERASER_TOOL };

/**
 * V select · H highlight (the mode last picked: text or freehand) · N note · D draw · E eraser · Esc back to select ·
 * Ctrl/⌘+Z undo · Ctrl/⌘+Shift+Z or Ctrl+Y redo. Ignored while typing, so a text box keeps
 * its own undo.
 */
export function useToolShortcuts() {
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const history = useHistory();
  const { role, highlightTool } = useViewer();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (!canAnnotate(role) || e.altKey) return;
        const redo = (key === "z" && e.shiftKey) || (key === "y" && e.ctrlKey && !e.shiftKey);
        if (key === "z" && !e.shiftKey) {
          e.preventDefault();
          history.undo();
        } else if (redo) {
          e.preventDefault();
          history.redo();
        }
        return;
      }
      if (e.altKey) return;
      if (e.key === "Escape") {
        interaction.activateTool("pointer");
        annotation.selection.clear();
        return;
      }
      const tool = key === "h" ? highlightTool : TOOL_KEYS[key];
      if (canAnnotate(role) && tool && !e.shiftKey && interaction.hasTool(tool)) interaction.activateTool(tool);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interaction, annotation, history, role, highlightTool]);
}
