/**
 * The only code that maps EmbedPDF annotation records to rows of our annotations API
 * and back (specs/viewer.md §5). Pure functions, unit-tested in sync.test.ts; the
 * hook that uses them is useAnnotationSync.ts.
 *
 * Geometry is page space on both sides: unscaled PDF points from the top-left of the
 * page as displayed, y down. `client_id` is the engine's `nm`, which survives reloads
 * (engine refs don't).
 */
import type { Annotation as EngineAnnotation, AnnotationDraft } from "@embedpdf/react/annotation";
import type {
  Annotation,
  AnnotationAuthor,
  AnnotationCreate,
  AnnotationKind,
  AnnotationPatch,
  InkStroke,
  Point,
  Rect,
} from "../../../lib/api";

export type { AnnotationKind, Rect, Point, InkStroke, AnnotationAuthor, AnnotationCreate, AnnotationPatch };
/** A row of GET /library/annotations/?document_id=… */
export type AnnotationRow = Annotation;

export type Role = "owner" | "commenter" | "viewer" | "editor" | null | undefined;

/** The kinds the Phase 1 UI creates and syncs. */
export const SYNCED_KINDS: readonly AnnotationKind[] = ["highlight", "note", "ink"];

const SUBTYPE_TO_KIND: Record<string, AnnotationKind> = {
  highlight: "highlight",
  underline: "underline",
  strikeout: "strikeout",
  squiggly: "squiggly",
  square: "area",
  ink: "ink",
  text: "note",
  "free-text": "freetext",
};

const round = (n: number) => Math.round(n * 100) / 100;

const DEFAULT_COLOR = "#FFD54F";

/** Our kind for an engine subtype, or null for one we don't store (links, widgets, popups…). */
export function kindOfSubtype(subtype: string): AnnotationKind | null {
  const kind = SUBTYPE_TO_KIND[subtype] ?? null;
  return kind && SYNCED_KINDS.includes(kind) ? kind : null;
}

type Quad = {
  upperLeft: { x: number; y: number };
  upperRight: { x: number; y: number };
  lowerLeft: { x: number; y: number };
  lowerRight: { x: number; y: number };
};

/** The upright box around one quad (a line of highlighted text). */
export function quadToRect(q: Quad): Rect {
  const xs = [q.upperLeft.x, q.upperRight.x, q.lowerLeft.x, q.lowerRight.x];
  const ys = [q.upperLeft.y, q.upperRight.y, q.lowerLeft.y, q.lowerRight.y];
  return [round(Math.min(...xs)), round(Math.min(...ys)), round(Math.max(...xs)), round(Math.max(...ys))];
}

export function rectToQuad([x0, y0, x1, y1]: Rect): Quad {
  return {
    upperLeft: { x: x0, y: y0 },
    upperRight: { x: x1, y: y0 },
    lowerLeft: { x: x0, y: y1 },
    lowerRight: { x: x1, y: y1 },
  };
}

function boxToRect(box: { x: number; y: number; width: number; height: number }): Rect {
  return [round(box.x), round(box.y), round(box.x + box.width), round(box.y + box.height)];
}

function normaliseColor(color: string | null | undefined): string {
  return /^#[0-9a-fA-F]{6}$/.test(color ?? "") ? (color as string).toUpperCase() : DEFAULT_COLOR;
}

/** The fields a change to an engine annotation can touch, as we store them. */
export function patchFromEngine(a: EngineAnnotation): AnnotationPatch | null {
  const kind = kindOfSubtype(a.subtype);
  if (!kind) return null;
  const color = normaliseColor((a as { color?: string | null }).color);
  const comment = a.contents ?? "";
  if (a.subtype === "highlight") {
    return { rects: a.quadPoints.map(quadToRect), ink: [], comment, color };
  }
  if (a.subtype === "ink") {
    const width = round(a.strokeWidth || 1);
    const ink = a.inkList.map((stroke) => ({
      points: stroke.map((p) => [round(p.x), round(p.y)] as Point),
      width,
    }));
    return { rects: [boxToRect(a.rect)], ink, comment, color };
  }
  if (a.subtype === "text") {
    return { rects: [boxToRect(a.rect)], ink: [], comment, color };
  }
  return null;
}

/** An engine annotation the user just made → the POST body. Null for kinds we don't store. */
export function createFromEngine(
  a: EngineAnnotation,
  ctx: { documentId: number; pageIndex: number; clientId: string; quote?: string },
): AnnotationCreate | null {
  const kind = kindOfSubtype(a.subtype);
  const patch = patchFromEngine(a);
  if (!kind || !patch || ctx.pageIndex < 0) return null;
  return {
    client_id: ctx.clientId,
    document: ctx.documentId,
    kind,
    page_index: ctx.pageIndex,
    text: kind === "highlight" ? (ctx.quote ?? "").slice(0, 10000) : "",
    ...patch,
  };
}

/** What changed between the stored row and the engine's record; null when nothing did. */
export function changedFields(row: Pick<AnnotationRow, keyof AnnotationPatch>, patch: AnnotationPatch): Partial<AnnotationPatch> | null {
  const out: Partial<AnnotationPatch> = {};
  if (JSON.stringify(row.rects) !== JSON.stringify(patch.rects)) out.rects = patch.rects;
  if (JSON.stringify(row.ink) !== JSON.stringify(patch.ink)) out.ink = patch.ink;
  if ((row.comment ?? "") !== patch.comment) out.comment = patch.comment;
  if (normaliseColor(row.color) !== patch.color) out.color = patch.color;
  return Object.keys(out).length ? out : null;
}

export function authorName(user: AnnotationAuthor): string {
  const full = `${user.first_name ?? ""} ${user.last_name ?? ""}`.trim();
  return full || user.username;
}

/** Authors edit their own annotations while they may comment. */
export function canEditRow(row: Pick<AnnotationRow, "user">, meId: number | undefined, role: Role): boolean {
  return row.user.id === meId && (role === "owner" || role === "commenter" || role === "editor");
}

/** Authors may delete their own; the document owner may delete anyone's. */
export function canDeleteRow(row: Pick<AnnotationRow, "user">, meId: number | undefined, role: Role): boolean {
  return canEditRow(row, meId, role) || role === "owner";
}

export function canAnnotate(role: Role): boolean {
  return role === "owner" || role === "commenter" || role === "editor";
}

/** A stored row → the engine draft that recreates it. Others' annotations come in locked. */
export function draftFromRow(row: AnnotationRow, opts: { editable: boolean }): AnnotationDraft | null {
  const common = {
    nm: row.client_id,
    author: authorName(row.user),
    contents: row.comment || null,
    locked: !opts.editable,
  };
  const color = normaliseColor(row.color);
  if (row.kind === "highlight" && row.rects.length) {
    return { subtype: "highlight", quadPoints: row.rects.map(rectToQuad), color, ...common };
  }
  if (row.kind === "ink" && row.ink.length) {
    const width = Math.max(...row.ink.map((s) => s.width));
    return {
      subtype: "ink",
      inkList: row.ink.map((s) => s.points.map(([x, y]) => ({ x, y }))),
      strokeWidth: width,
      color,
      ...common,
    };
  }
  if (row.kind === "note" && row.rects.length) {
    const [x0, y0, x1, y1] = row.rects[0];
    return { subtype: "text", rect: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, color, ...common };
  }
  return null;
}

/** What polling found: rows to add to the engine, rows to update, client_ids to remove. */
export interface RowDiff {
  added: AnnotationRow[];
  changed: AnnotationRow[];
  removed: string[];
}

/** Compare the rows we know with a fresh list from the server, by client_id and updated_at. */
export function diffRows(known: ReadonlyMap<string, AnnotationRow>, fresh: readonly AnnotationRow[]): RowDiff {
  const seen = new Set<string>();
  const added: AnnotationRow[] = [];
  const changed: AnnotationRow[] = [];
  for (const row of fresh) {
    seen.add(row.client_id);
    const before = known.get(row.client_id);
    if (!before) added.push(row);
    else if (before.updated_at !== row.updated_at) changed.push(row);
  }
  const removed = [...known.keys()].filter((id) => !seen.has(id));
  return { added, changed, removed };
}

/** A new client id for an annotation the engine made without a name. */
export function newClientId(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  // Insecure contexts (http on a LAN address) have no randomUUID; getRandomValues works everywhere.
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
