/**
 * What goes with the drawing tools besides their buttons, mounted once per viewer:
 * - desktop-only cursors that show the tool's colour and size: skipped completely on coarse/touch
 *   pointers (`pointer: coarse`), and zoom-dependent ink cursors only subscribe when `ink` or
 *   `ink-highlight` is active, quantized to integer diameters so zooming doesn't churn re-renders
 *   (specs/viewer.md Phase 8);
 * - the options row (ToolOptions) opens whenever another tool is picked, and auto-hides as soon
 *   as a canvas gesture starts while a tool with options is active.
 */
import { useEffect, useState } from "react";
import { useAnnotationDefaults } from "@embedpdf/react/annotation";
import { useInteractionEvent, useInteractionState, useToolCursor } from "@embedpdf/react/interaction";
import { useStageState } from "@embedpdf/react/stage";

import { useViewer } from "../store";
import { COMMENT_PIN_DEFAULT_COLOR, commentPinCursor } from "./commentPinStyle";
import { ERASER_TOOL } from "./eraserGeometry";
import { eraserRadiusPx, TOOLS_WITH_OPTIONS } from "./palette";

/** CSS pixels per page point at 100%. */
const PX_PER_PT = 4 / 3;

const svg = (size: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>`;

/** Quantize a tool's cursor diameter to an integer in [4, 26] CSS px (stays within 32 px cursor cap). */
function cursorDiameter(widthPt: number, zoom: number): number {
  return Math.min(26, Math.max(4, Math.round(widthPt * (zoom || 1) * PX_PER_PT)));
}

/** A dot the size of the line the tool draws, outlined so it shows on any colour. */
function dotCursor(color: string, diameter: number, translucent = false) {
  const size = diameter + 4;
  const c = size / 2;
  const fill = translucent ? `fill="${color}" fill-opacity="0.55"` : `fill="${color}"`;
  return {
    svg: svg(
      size,
      `<circle cx="${c}" cy="${c}" r="${diameter / 2 + 1}" fill="none" stroke="rgba(0,0,0,0.55)" stroke-width="1"/>` +
        `<circle cx="${c}" cy="${c}" r="${diameter / 2}" ${fill} stroke="#fff" stroke-width="1"/>`,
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

/** True on touch-primary devices (`pointer: coarse`), where SVG mouse cursors are never shown. */
function useIsCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarse(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return coarse;
}

/** Zoom-dependent dot cursor, mounted only while `ink` or `ink-highlight` is active on desktop. */
function InkDotCursor({ toolId }: { toolId: "ink" | "ink-highlight" }) {
  const isMarker = toolId === "ink-highlight";
  const defaults = useAnnotationDefaults(toolId) as { color?: string; strokeWidth?: number };
  const color = defaults.color ?? (isMarker ? "#FFD54F" : "#E03131");
  const strokeWidth = defaults.strokeWidth ?? (isMarker ? 12 : 2);
  // Selector returns a quantized integer diameter so smooth zooming only re-renders on pixel-step changes.
  const diameter = useStageState((s) => cursorDiameter(strokeWidth, s.zoomLevel));

  useToolCursor({
    toolId,
    cursors: { crosshair: dotCursor(color, diameter, isMarker) },
  });
  return null;
}

/** A dual-contrast ring cursor matching the exact eraser radius (always <= 32×32 px). */
function eraserRingCursor(radiusPx: number) {
  const size = radiusPx * 2 + 4;
  const c = size / 2;
  return {
    svg: svg(
      size,
      `<circle cx="${c}" cy="${c}" r="${radiusPx}" fill="rgba(255,255,255,0.45)" stroke="#fff" stroke-width="2.5"/>` +
        `<circle cx="${c}" cy="${c}" r="${radiusPx}" fill="none" stroke="#1f2937" stroke-width="1.25"/>`,
    ),
    hotspot: { x: c, y: c },
  };
}

/** Dynamic eraser ring cursor, mounted only while `eraser` is active on desktop. */
function EraserCursor() {
  const { eraserSize } = useViewer();
  const radiusPx = eraserRadiusPx(eraserSize);
  useToolCursor({
    toolId: ERASER_TOOL,
    cursors: { crosshair: eraserRingCursor(radiusPx) },
  });
  return null;
}

/** Desktop-only custom SVG cursors (never mounted on touch/coarse devices). */
function DesktopToolCursors() {
  const activeToolId = useInteractionState((s) => s.activeToolId);
  const highlight = useAnnotationDefaults("highlight") as { color?: string };
  const note = useAnnotationDefaults("note") as { color?: string };

  useToolCursor({ toolId: "highlight", cursors: { text: textHighlightCursor(highlight.color ?? "#FFD54F") } });
  useToolCursor({ toolId: "note", cursors: { crosshair: commentPinCursor(note.color ?? COMMENT_PIN_DEFAULT_COLOR) } });

  if (activeToolId === "ink" || activeToolId === "ink-highlight") {
    return <InkDotCursor toolId={activeToolId} />;
  }
  if (activeToolId === ERASER_TOOL) {
    return <EraserCursor />;
  }
  return null;
}

export function ToolSettings() {
  const { setToolOptionsOpen } = useViewer();
  const isCoarse = useIsCoarsePointer();

  useInteractionEvent(
    (i) => i.onToolChanged,
    ({ toolId, previousToolId }) => {
      if (toolId !== previousToolId) setToolOptionsOpen(true);
    },
  );

  // Dismiss ToolOptions as soon as a drawing/marking gesture starts on the PDF canvas.
  useInteractionEvent(
    (i) => i.onGestureStarted,
    ({ toolId }) => {
      if (TOOLS_WITH_OPTIONS.has(toolId)) setToolOptionsOpen(false);
    },
  );

  return isCoarse ? null : <DesktopToolCursors />;
}
