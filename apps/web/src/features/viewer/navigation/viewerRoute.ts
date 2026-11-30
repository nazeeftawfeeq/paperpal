/**
 * Pure viewer routing & initial reading-position helpers:
 * - Context-preserving Back URL resolution (`location.state.from` -> visible folder -> shared/root).
 * - `?page=N` (1-based) query parameter parsing and initial viewpoint resolution with page clamping.
 */
import type { Document, ReadingState } from "../../../lib/api";

export interface ViewerLocationState {
  from?: unknown;
}

export function clampNumber(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
}

/**
 * Resolve where the Viewer's Back button returns:
 * 1. `location.state.from` when it points inside `/library` (preserving folder, view & search query).
 * 2. `/library/f/:folder` if the user owns the document and it lives in a folder.
 * 3. `/library/shared` if the document is shared with the user.
 * 4. `/library` otherwise.
 */
export function resolveViewerBackUrl(
  doc: Pick<Document, "folder" | "my_role"> | null | undefined,
  locationState: unknown,
): string {
  const from = (locationState as ViewerLocationState | null | undefined)?.from;
  if (
    typeof from === "string" &&
    (from === "/library" || from.startsWith("/library/") || from.startsWith("/library?"))
  ) {
    return from;
  }
  if (doc?.folder && doc.my_role === "owner") {
    return `/library/f/${doc.folder}`;
  }
  if (doc?.my_role && doc.my_role !== "owner") {
    return "/library/shared";
  }
  return "/library";
}

/**
 * Parse a 1-based `?page=N` URL query param into a 0-based `pageIndex`.
 * Returns `undefined` for missing, non-integer, zero, negative, or non-numeric values.
 */
export function parsePageQueryParam(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined;
  return parsed - 1;
}

export interface ResolvedInitialViewpoint {
  pageIndex: number;
  fractionX: number;
  fractionY: number;
  zoom: { mode: "automatic" | "fit-width" | "fit-page" } | { level: number };
  rotation: 0 | 90 | 180 | 270;
  /** True when the viewpoint came from an explicit `?page=N` deep link rather than saved state. */
  fromDeepLink: boolean;
}

/**
 * Compute the initial stage viewpoint from optional `?page=N` deep link + optional saved ReadingState.
 *
 * - When `initialPageIndex` is provided, jumps to `clamp(initialPageIndex, 0, pageCount - 1)` at
 *   top-of-page (`0, 0`), preserving saved `zoom`/`zoom_mode`/`rotation` when present (or
 *   `automatic` zoom otherwise).
 * - When `initialPageIndex` is absent and `saved` exists, restores `saved` identically to before.
 * - Returns `null` when there is neither a deep link nor a saved state (or `pageCount <= 0`).
 */
export function resolveInitialViewpoint(opts: {
  saved: ReadingState | null;
  initialPageIndex?: number;
  pageCount: number;
  isCompact: boolean;
}): ResolvedInitialViewpoint | null {
  const { saved, initialPageIndex, pageCount, isCompact } = opts;
  if (pageCount <= 0) return null;

  const resolveZoom = (
    state: ReadingState | null,
  ): { mode: "automatic" | "fit-width" | "fit-page" } | { level: number } => {
    if (!state) return { mode: "automatic" };
    if (state.zoom_mode !== "custom") return { mode: state.zoom_mode };
    // A level saved on a wide screen would overflow a phone: fit the width there instead.
    return isCompact ? { mode: "fit-width" } : { level: state.zoom };
  };

  if (initialPageIndex !== undefined) {
    return {
      pageIndex: clampNumber(initialPageIndex, 0, pageCount - 1),
      fractionX: 0,
      fractionY: 0,
      zoom: resolveZoom(saved),
      rotation: saved ? saved.rotation : 0,
      fromDeepLink: true,
    };
  }

  if (!saved) return null;

  return {
    pageIndex: clampNumber(saved.page_index, 0, pageCount - 1),
    fractionX: saved.position_x,
    fractionY: saved.position_y,
    zoom: resolveZoom(saved),
    rotation: saved.rotation,
    fromDeepLink: false,
  };
}
