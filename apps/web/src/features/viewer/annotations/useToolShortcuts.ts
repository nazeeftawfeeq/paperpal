import { useEffect } from "react";
import { useInteraction } from "@embedpdf/react/interaction";
import { useAnnotation } from "@embedpdf/react/annotation";
import { useViewer } from "../store";
import { canAnnotate } from "./sync";

/** V select · H highlight · N note · D draw · E eraser · Esc back to select. Ignored while typing. */
export function useToolShortcuts() {
  const interaction = useInteraction();
  const annotation = useAnnotation();
  const { role, setEraser } = useViewer();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (e.key === "Escape") {
        setEraser(false);
        interaction.activateTool("pointer");
        annotation.selection.clear();
        return;
      }
      if (!canAnnotate(role)) return;
      const tools: Record<string, string> = { v: "pointer", h: "highlight", n: "note", d: "ink" };
      const key = e.key.toLowerCase();
      if (tools[key]) {
        setEraser(false);
        interaction.activateTool(tools[key]);
      } else if (key === "e") {
        setEraser(true);
        interaction.activateTool("pointer");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [interaction, annotation, role, setEraser]);
}
