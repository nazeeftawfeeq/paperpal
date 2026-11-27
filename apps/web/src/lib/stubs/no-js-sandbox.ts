/**
 * Stands in for `@embedpdf/core-js-sandbox` (QuickJS), so the engine that runs a PDF's
 * JavaScript is never in our build (vite.config.ts aliases it here). PDF JavaScript is off
 * in the viewer settings too; this makes sure it can't be turned on by accident.
 */
export function createQuickJsSandbox(): never {
  throw new Error("PDF JavaScript is disabled in PaperPal.");
}
