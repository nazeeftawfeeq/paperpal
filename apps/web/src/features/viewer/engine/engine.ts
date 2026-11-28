/**
 * The PDF engine (EmbedPDF v3: PDFium compiled to WebAssembly, in a Web Worker) and the
 * plugins the viewer uses. Both are created once at module scope: `<Viewer>` reads them
 * only when it mounts, and the engine allocates nothing until the first document opens.
 *
 * Security (specs/viewer.md Phase 0): never register `actionsPlugin`. It is the only way
 * a PDF's JavaScript can run. Links only open http(s), mailto and tel addresses.
 */
import { localEngine } from "@embedpdf/engine";
import { createCapabilityToken } from "@embedpdf/react/runtime";
import { stagePlugin, type StageCapability } from "@embedpdf/react/stage";
import { renderPlugin } from "@embedpdf/react/render";
import { interactionPlugin } from "@embedpdf/react/interaction";
import { selectionPlugin } from "@embedpdf/react/selection";
import { annotationPlugin } from "@embedpdf/react/annotation";
import { linkPlugin } from "@embedpdf/react/link";
import { historyPlugin } from "@embedpdf/react/history";
import { searchPlugin } from "@embedpdf/react/search";
import { outlinePlugin } from "@embedpdf/react/outline";
import { AREA_STROKE_WIDTH, FREETEXT_DEFAULT_COLOR, FREETEXT_DEFAULT_SIZE } from "../annotations/sync";
import { COMMENT_PIN_DEFAULT_COLOR } from "../annotations/commentPinStyle";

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

/** Height of the top bar (48 px); used by StagePaddingSync on phones where the bar floats. */
export const TOP_BAR_HEIGHT = 48;
/** Room under the last page for the floating pill (desktop/tablet), so it never covers the end. */
export const PILL_ROOM = 72;

/**
 * The thumbnail strip in the left rail is a second view (lens) of the same document, with its
 * own camera: `<Stage token={ThumbsToken}>`, `useStage(ThumbsToken)`. It mounts only the
 * thumbnails on screen, and never selects text or draws.
 */
export const ThumbsToken = createCapabilityToken<StageCapability>("stage-thumbs");
export const THUMB_WIDTH = 132;
/** Below each thumbnail: its page number. */
export const THUMB_LABEL = 22;

/** Underline, strike-through and squiggly: text markup that isn't multiplied like a highlight. */
const TEXT_LINE_DEFAULTS = { color: "#FF6B6B", blendMode: "normal" as const };

export const plugins = [
  stagePlugin({
    padding: { top: 16, right: 24, bottom: PILL_ROOM, left: 24 },
    // Narrow stage containers tighten horizontal gutters; StagePaddingSync adjusts top/bottom
    // for phone vs desktop/tablet.
    responsive: [{ name: "compact", when: { maxWidth: 600 }, settings: { padding: { top: 16, right: 4, bottom: PILL_ROOM, left: 4 } } }],
  }),
  stagePlugin({
    id: "stage-thumbs",
    token: ThumbsToken,
    layout: "vertical",
    zoom: { pageWidth: THUMB_WIDTH },
    gap: { px: 10 },
    padding: { top: 12, right: 12, bottom: 12, left: 12 },
    pageFrame: { bottom: THUMB_LABEL },
    fitAlign: { x: "center", y: "start" },
    interaction: false,
    zoomGestures: false,
    scrollChaining: false,
    responsive: [],
  }),
  // Uncompressed local fast path: skips worker PNG compression and main-thread PNG decode on
  // high-DPR zoomed tiles while keeping EmbedPDF's default 640 px base & tile tuning (specs/viewer.md Phase 8).
  renderPlugin({ format: "bmp" }),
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
      // Native stroke grouping (800 ms, EmbedPDF's default) keeps handwritten words/sketches as
      // one annotation across the PDF, Annotations log and export with zero flicker or sync races
      // (specs/viewer.md Phase 8). When the pen lifts, EmbedPDF fits Acrobat/PDFium cubic curves
      // (within √2 pt), which can round sharp corners by a pixel or two at 100%.
      {
        id: "ink",
        enables: ["annotation-draw"],
        defaults: { color: "#E03131", strokeWidth: 2 },
        ink: { groupStrokesMs: 800 },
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
      // A new comment pin is selected at once so its comment box opens; the tool goes back to Select.
      // `ghost: false` suppresses EmbedPDF's legacy yellow sticky-note hover ghost; ToolSettings supplies
      // our modern teardrop pin cursor instead.
      { id: "note", defaults: { color: COMMENT_PIN_DEFAULT_COLOR }, ghost: false, afterCreate: { select: true, tool: "default" } },
      // Underline, strike-through and squiggly come from the bar over selected text
      // (`createFromSelection`), in the colour picked there.
      { id: "underline", enables: ["text-select"], defaults: TEXT_LINE_DEFAULTS, afterCreate: { select: false, tool: "stay" } },
      { id: "strikeout", enables: ["text-select"], defaults: TEXT_LINE_DEFAULTS, afterCreate: { select: false, tool: "stay" } },
      { id: "squiggly", enables: ["text-select"], defaults: TEXT_LINE_DEFAULTS, afterCreate: { select: false, tool: "stay" } },
      // The area tool: drag a box around a figure, a table or a passage of a scan (works with
      // no text layer). Drawn only by dragging (a stray click makes nothing), never turned with
      // a rotated view, since we store an upright box. Selected when made, so its card opens.
      {
        id: "square",
        enables: ["annotation-draw"],
        defaults: { color: "#FFD54F", strokeWidth: AREA_STROKE_WIDTH },
        clickCreate: false,
        upright: false,
        afterCreate: { select: true, tool: "default" },
      },
      // A text box typed on the page: a click places it and typing starts; no border or fill, only
      // the text. Its colour and size are the text's.
      {
        id: "free-text",
        defaults: { color: "#000000", strokeWidth: 0, fontColor: FREETEXT_DEFAULT_COLOR, fontSize: FREETEXT_DEFAULT_SIZE },
        upright: false,
        afterCreate: { select: true, tool: "default", editText: true },
      },
    ],
    // We store annotations upright, so there's no handle to turn one.
    chrome: { rotationHandle: { enabled: false } },
  }),
  linkPlugin(),
  // In-document search: hits in yellow, the active one in orange, multiplied with the page so
  // the words stay readable (Chrome's colours). The hit list is in the left rail.
  searchPlugin({ highlight: { color: "#FFE066", activeColor: "#FF9632", blendMode: "multiply" } }),
  // The PDF's own outline (bookmarks). It's read only when the Contents tab first asks for it.
  // An item's action goes through the link plugin (there is no actions plugin), so it can only
  // move the view or open an http(s), mailto or tel address, like a link.
  outlinePlugin(),
  // Undo and redo of annotation changes. Rows loaded from our API come in through
  // `import(…, { history: false })`, so only the user's own changes are steps.
  historyPlugin(),
];
