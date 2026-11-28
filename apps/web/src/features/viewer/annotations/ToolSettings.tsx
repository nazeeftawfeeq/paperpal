/**
 * What goes with the drawing tools besides their buttons, mounted once per viewer:
 * - cursors that show the tool's colour and size: a dot as wide as the pen's line at the
 *   current zoom, a translucent one for the freehand highlighter, and a text cursor with a
 *   colour tab for the text highlighter;
 * - the options row (ToolOptions) opens again whenever another tool is picked.
 */
import { useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useInteractionEvent, useToolCursor } from "@embedpdf/react/interaction";
import { useStageState } from "@embedpdf/react/stage";

import { useViewer } from "../store";
import { COMMENT_PIN_DEFAULT_COLOR, commentPinCursor } from "./commentPinStyle";

/** CSS pixels per page point at 100%. */
const PX_PER_PT = 4 / 3;

const svg = (size: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`;

/** A dot the size of the line the tool draws, outlined so it shows on any colour. */
function dotCursor(color: string, widthPt: number, zoom: number, translucent = false) {
  // Capped so the image stays within 32 px, the largest cursor every browser shows.
  const d = Math.min(26, Math.max(4, Math.round(widthPt * zoom * PX_PER_PT)));
  const size = d + 4;
  const c = size / 2;
  const fill = translucent ? `fill="${color}" fill-opacity="0.55"` : `fill="${color}"`;
  return {
    svg: svg(
      size,
      `<circle cx="${c}" cy="${c}" r="${d / 2 + 1}" fill="none" stroke="rgba(0,0,0,0.55)" stroke-width="1"/>` +
        `<circle cx="${c}" cy="${c}" r="${d / 2}" ${fill} stroke="#fff" stroke-width="1"/>`,
    ),
    hotspot: { x: c, y: c },
  };
}

/** A text cursor with a tab in the highlighter's colour. */
function textHighlightCursor(color: string) {
  return {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="24" viewBox="0 0 20 24">' +
      '<path d="M5 3h6M8 3v18M5 21h6" stroke="#fff" stroke-width="3.5" stroke-linecap="round" fill="none"/>' +
      '<path d="M5 3h6M8 3v18M5 21h6" stroke="#111" stroke-width="1.5" stroke-linecap="round" fill="none"/>' +
      `<rect x="11.5" y="13.5" width="7" height="8" rx="1.5" fill="${color}" stroke="#111" stroke-width="1"/></svg>`,
    hotspot: { x: 8, y: 12 },
  };
}

export function ToolSettings() {
  const { setToolOptionsOpen } = useViewer();
  const zoom = useStageState((s) => s.zoomLevel) || 1;
  const ink = useAnnotationDefaults("ink") as { color?: string; strokeWidth?: number };
  const marker = useAnnotationDefaults("ink-highlight") as { color?: string; strokeWidth?: number };
  const highlight = useAnnotationDefaults("highlight") as { color?: string };
  const note = useAnnotationDefaults("note") as { color?: string };

  useToolCursor({ toolId: "ink", cursors: { crosshair: dotCursor(ink.color ?? "#E03131", ink.strokeWidth ?? 2, zoom) } });
  useToolCursor({
    toolId: "ink-highlight",
    cursors: { crosshair: dotCursor(marker.color ?? "#FFD54F", marker.strokeWidth ?? 12, zoom, true) },
  });
  useToolCursor({ toolId: "highlight", cursors: { text: textHighlightCursor(highlight.color ?? "#FFD54F") } });
  useToolCursor({ toolId: "note", cursors: { crosshair: commentPinCursor(note.color ?? COMMENT_PIN_DEFAULT_COLOR) } });

  useInteractionEvent(
    (i) => i.onToolChanged,
    ({ toolId, previousToolId }) => {
      if (toolId !== previousToolId) setToolOptionsOpen(true);
    },
  );
  return null;
}
