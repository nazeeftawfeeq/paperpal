/**
 * Shared external store for `<InkTool />`, `<InkLayer />`, `<InkRenderer />`, and `<Eraser />`.
 *
 * Kept in a plain `.ts` module so React Fast Refresh stays clean in `InkTool.tsx` and `Eraser.tsx`
 * while both tools coordinate live drafts, drag/resize transforms, real-time part-eraser previews,
 * and flicker-free WASM commit bridges through a single `useSyncExternalStore` subscription.
 */
import type { Annotation as EngineAnnotation } from "@embedpdf/react/annotation";
import type { InkPoint } from "./inkPath";

export type InkToolId = "ink" | "ink-highlight";
export type InkPageRef = EngineAnnotation["page"];
export type InkAnnotation = Extract<EngineAnnotation, { subtype: "ink" }>;

export interface ActiveDraft {
  toolId: InkToolId;
  page: InkPageRef;
  color: string;
  strokeWidth: number;
  strokes: InkPoint[][];
  /** Start index in `strokes` for each physical pointerdown gesture (so Undo/cancel drops a whole drag). */
  gestureStarts: number[];
  drawing: boolean;
}

export interface CommittingDraft {
  nm: string;
  toolId: InkToolId;
  pageObj: number;
  color: string;
  strokeWidth: number;
  strokes: InkPoint[][];
}

export interface ErasePreview {
  readonly pageObj: number;
  readonly strokesByKey: ReadonlyMap<string, readonly (readonly InkPoint[])[]>;
}

export interface CommittingErase {
  readonly token: number;
  readonly strokes: readonly (readonly InkPoint[])[];
}

export interface InkStoreSnapshot {
  draft: ActiveDraft | null;
  committing: readonly CommittingDraft[];
  transforming: ReadonlySet<string>;
  erasePreview: ErasePreview | null;
  committingErases: ReadonlyMap<string, CommittingErase>;
}

export const EMPTY_INK_SET: ReadonlySet<string> = new Set();
const EMPTY_ERASES: ReadonlyMap<string, CommittingErase> = new Map();

let snapshot: InkStoreSnapshot = {
  draft: null,
  committing: [],
  transforming: EMPTY_INK_SET,
  erasePreview: null,
  committingErases: EMPTY_ERASES,
};
let nextEraseToken = 1;
const listeners = new Set<() => void>();

export function getInkSnapshot(): InkStoreSnapshot {
  return snapshot;
}

export function emitInkStore(patch: Partial<InkStoreSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((l) => l());
}

export function subscribeInkStore(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Stable key matching `<InkLayer />`, `InkRenderer`, and live part-eraser overrides. */
export function inkKey(a: Pick<EngineAnnotation, "ref" | "nm">): string {
  if (a.nm) return a.nm;
  return a.ref.kind === "objectNumber"
    ? `${a.ref.page.objectNumber}:o${a.ref.objectNumber}`
    : `${a.ref.page.objectNumber}:b${a.ref.baseIndex}`;
}

/** Publish or clear the live part-eraser stroke overrides for the active drag. */
export function setErasePreview(preview: ErasePreview | null) {
  if (snapshot.erasePreview === preview) return;
  emitInkStore({ erasePreview: preview });
}

/**
 * Atomically hand off live part-eraser overrides into `committingErases` so `<InkLayer />`
 * never flickers while PDFium WASM persists `annotation.update` / `delete`. Returns per-key tokens.
 */
export function beginEraseCommit(
  entries: ReadonlyMap<string, readonly (readonly InkPoint[])[]>,
): Map<string, number> {
  const tokens = new Map<string, number>();
  if (entries.size === 0) {
    if (snapshot.erasePreview !== null) emitInkStore({ erasePreview: null });
    return tokens;
  }
  const next = new Map(snapshot.committingErases);
  for (const [key, strokes] of entries) {
    const token = nextEraseToken++;
    tokens.set(key, token);
    next.set(key, { token, strokes });
  }
  emitInkStore({ erasePreview: null, committingErases: next });
  return tokens;
}

/** Release a `committingErases` bridge entry once WASM settles (only if its token still matches). */
export function endEraseCommit(key: string, token: number) {
  const existing = snapshot.committingErases.get(key);
  if (!existing || existing.token !== token) return;
  const next = new Map(snapshot.committingErases);
  next.delete(key);
  emitInkStore({ committingErases: next.size ? next : EMPTY_ERASES });
}

/** Latest visible strokes for an ink annotation (includes pending erase commits so rapid drags chain). */
export function getEffectiveInkStrokes(
  a: Pick<InkAnnotation, "ref" | "nm" | "inkList">,
): readonly (readonly InkPoint[])[] {
  const key = inkKey(a);
  return snapshot.erasePreview?.strokesByKey.get(key) ?? snapshot.committingErases.get(key)?.strokes ?? a.inkList;
}
