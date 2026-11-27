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
import { historyPlugin } from "@embedpdf/react/history";

export const engine = localEngine({
  // Noto Hebrew/Arabic fallback fonts (~210 KB gzip) only matter for PDFs that use those
  // scripts without embedding their fonts; leave them out of every first load.
  defaultFallbackFonts: false,
});

/**
 * Selected text is tinted light blue and multiplied with the page, so the words stay black
 * under it (the selection layer is wrapped in a `mix-blend-mode: multiply` box in ViewerPage).
 */
export const TEXT_SELECTION_COLOR = "#B4D7FF";

export const plugins = [
  stagePlugin(),
  renderPlugin(),
  interactionPlugin(),
  selectionPlugin({ color: TEXT_SELECTION_COLOR }),
  annotationPlugin({
    tools: [
      // Drawing and highlighting work as in Chrome's and Edge's viewers: a new annotation isn't
      // selected and the tool stays on, and a drag that starts on an existing annotation draws
      // or highlights too, instead of grabbing it (the built-in tools also enable
      // "annotation-edit"; editing is the Select tool's job).
      // Highlights multiply with the page, while dragging (the engine's live preview) and after.
      {
        id: "highlight",
        enables: ["text-select"],
        defaults: { color: "#FFD54F", blendMode: "multiply" },
        afterCreate: { select: false, tool: "stay" },
      },
      // Each stroke is its own drawing, saved (and one undo step) the moment the pen lifts,
      // instead of waiting to group strokes (the engine's default waits 800 ms). When the pen
      // lifts, EmbedPDF redraws the stroke as the curves Acrobat and PDFium fit to its points
      // (within √2 pt), which can round a sharp corner by a pixel or two at 100%; that fit is
      // fixed in the engine. The e2e test "a drawing stays where it was drawn" measures it.
      {
        id: "ink",
        enables: ["annotation-draw"],
        defaults: { color: "#E03131", strokeWidth: 2 },
        ink: { groupStrokesMs: 0 },
        afterCreate: { select: false, tool: "stay" },
      },
      // The freehand highlighter (the Highlight button's second mode): wide ink multiplied with
      // the page, stored as `ink_highlight`. Like the pen it saves each stroke as it ends. The
      // built-in one also straightens nearly straight strokes when the pen lifts; that's off, so
      // a stroke never changes shape after it's drawn.
      {
        id: "ink-highlight",
        enables: ["annotation-draw"],
        defaults: { color: "#FFD54F", strokeWidth: 12, blendMode: "multiply" },
        ink: { groupStrokesMs: 0 },
        afterCreate: { select: false, tool: "stay" },
      },
      // A new note is selected at once so its comment box opens; the tool goes back to Select.
      { id: "note", defaults: { color: "#FFD54F" }, afterCreate: { select: true, tool: "default" } },
    ],
  }),
  linkPlugin(),
  // Undo and redo of annotation changes. Rows loaded from our API come in through
  // `import(…, { history: false })`, so only the user's own changes are steps.
  historyPlugin(),
];
