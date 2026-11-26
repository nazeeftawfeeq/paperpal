/**
 * The PDF engine (EmbedPDF v3: PDFium compiled to WebAssembly, in a Web Worker) and the
 * plugins the viewer uses. Both are created once at module scope: `<Viewer>` reads them
 * only when it mounts, and the engine allocates nothing until the first document opens.
 *
 * Security (specs/viewer.md Phase 0): never register `actionsPlugin`. It is the only way
 * a PDF's JavaScript can run. Links only open http(s), mailto and tel addresses.
 */
import { localEngine } from "@embedpdf/engine";
import { stagePlugin } from "@embedpdf/react/stage";
import { renderPlugin } from "@embedpdf/react/render";
import { interactionPlugin } from "@embedpdf/react/interaction";
import { selectionPlugin } from "@embedpdf/react/selection";
import { annotationPlugin } from "@embedpdf/react/annotation";
import { linkPlugin } from "@embedpdf/react/link";

export const engine = localEngine({
  // Noto Hebrew/Arabic fallback fonts (~210 KB gzip) only matter for PDFs that use those
  // scripts without embedding their fonts; leave them out of every first load.
  defaultFallbackFonts: false,
});

export const plugins = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  selectionPlugin(),
  annotationPlugin({
    tools: [
      { id: "highlight", defaults: { color: "#FFD54F" } },
      // Strokes drawn within 600 ms of each other become one ink annotation.
      { id: "ink", defaults: { color: "#E03131", strokeWidth: 2 }, ink: { groupStrokesMs: 600 } },
      // A new note is selected at once so its comment box opens; the tool goes back to Select.
      { id: "note", defaults: { color: "#FFD54F" }, afterCreate: { select: true, tool: "default" } },
    ],
  }),
  linkPlugin(),
];
