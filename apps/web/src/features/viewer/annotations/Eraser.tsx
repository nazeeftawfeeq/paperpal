/**
 * The eraser: while it's on, clicking a drawing (an ink annotation you may delete)
 * removes it. EmbedPDF has no eraser tool, so this rides the Select tool: a click
 * selects the drawing and this deletes it at once.
 */
import { useAnnotation, useAnnotationEvent } from "@embedpdf/react/annotation";
import { useViewer } from "../store";
import { useAnnotationRows } from "./useAnnotationSync";

export function Eraser() {
  const { eraser } = useViewer();
  const annotation = useAnnotation();
  const sync = useAnnotationRows();

  useAnnotationEvent(
    (a) => a.onSelectionChanged,
    ({ refs }) => {
      if (!eraser || refs.length === 0) return;
      for (const ref of refs) {
        const a = annotation.get(ref);
        if (a?.subtype === "ink" && sync.canDelete(a)) void sync.remove(a);
      }
      annotation.selection.clear();
    },
  );
  return null;
}
