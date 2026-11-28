/**
 * The only code that maps EmbedPDF annotation records to rows of our annotations API
 * and back (specs/viewer.md §5). Pure functions, unit-tested in sync.test.ts; the
 * hook that uses them is useAnnotationSync.ts.
 *
 * Geometry is page space on both sides: unscaled PDF points from the top-left of the
 * page as displayed, y down. `client_id` is the engine's `nm`, which survives reloads
 * (engine refs don't).
 */
import type { Annotation as EngineAnnotation, AnnotationBundle, AnnotationDraft } from "@embedpdf/react/annotation";
import type {
  Annotation,
  AnnotationAuthor,
  AnnotationComment,
  AnnotationCreate,
  AnnotationKind,
  AnnotationPatch,
  InkStroke,
  Point,
  Rect,
} from "../../../lib/api";

export type { AnnotationKind, Rect, Point, InkStroke, AnnotationAuthor, AnnotationComment, AnnotationCreate, AnnotationPatch };
/** A row of GET /library/annotations/?document_id=… */
export type AnnotationRow = Annotation;

export type Role = "owner" | "commenter" | "viewer" | "editor" | null | undefined;

/** The kinds the UI creates and syncs: every kind our API stores. */
export const SYNCED_KINDS: readonly AnnotationKind[] = [
  "highlight", "underline", "strikeout", "squiggly", "area", "ink", "ink_highlight", "note", "freetext",
];

/** Text markup: made from selected text, with the quote stored. One kind can become another. */
export const TEXT_MARKUP_KINDS: readonly AnnotationKind[] = ["highlight", "underline", "strikeout", "squiggly"];
export type TextMarkupKind = "highlight" | "underline" | "strikeout" | "squiggly";
export const isTextMarkup = (kind: string | null | undefined): kind is TextMarkupKind =>
  TEXT_MARKUP_KINDS.includes(kind as AnnotationKind);

/** An area's outline, in points (the export draws it the same). */
export const AREA_STROKE_WIDTH = 2;
/** A text box's colour and size when the row has none. */
export const FREETEXT_DEFAULT_COLOR = "#212529";
export const FREETEXT_DEFAULT_SIZE = 12;

/** The engine's intent on a highlighter-pen stroke (an ink annotation, `/IT /InkHighlight`). */
export const INK_HIGHLIGHT_INTENT = "ink-highlight";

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

function normaliseColor(color: string | null | undefined, fallback = DEFAULT_COLOR): string {
  return /^#[0-9a-fA-F]{6}$/.test(color ?? "") ? (color as string).toUpperCase() : fallback;
}

/**
 * Our kind for an engine annotation we store, or null. A reply in a comment thread (or a
 * grouped annotation) is a `text` annotation pointing at another one: not a note of ours.
 */
export function kindOf(a: Pick<EngineAnnotation, "subtype"> & { reply?: unknown; intent?: unknown }): AnnotationKind | null {
  if (a.reply) return null;
  if (a.subtype === "ink" && a.intent === INK_HIGHLIGHT_INTENT) return "ink_highlight";
  return kindOfSubtype(a.subtype);
}

/** The fields a change to an engine annotation can touch, as we store them. */
export function patchFromEngine(a: EngineAnnotation): AnnotationPatch | null {
  const kind = kindOf(a);
  if (!kind) return null;
  const color = normaliseColor((a as { color?: string | null }).color);
  const comment = a.contents ?? "";
  const plain = { kind, ink: [], comment, color, font_size: null };
  if (a.subtype === "highlight" || a.subtype === "underline" || a.subtype === "strikeout" || a.subtype === "squiggly") {
    return { ...plain, rects: a.quadPoints.map(quadToRect) };
  }
  if (a.subtype === "ink") {
    const width = round(a.strokeWidth || 1);
    const ink = a.inkList.map((stroke) => ({
      points: stroke.map((p) => [round(p.x), round(p.y)] as Point),
      width,
    }));
    return { ...plain, rects: [boxToRect(a.rect)], ink };
  }
  if (a.subtype === "text") {
    return { ...plain, rects: [boxToRect(a.rect)] };
  }
  if (a.subtype === "square") {
    return { ...plain, rects: [boxToRect(a.box ?? a.rect)] };
  }
  if (a.subtype === "free-text") {
    // A text box's colour is its text's; its comment is the text in it.
    return {
      ...plain,
      rects: [boxToRect(a.box ?? a.rect)],
      color: normaliseColor(a.fontColor, FREETEXT_DEFAULT_COLOR),
      font_size: round(a.fontSize || FREETEXT_DEFAULT_SIZE),
    };
  }
  return null;
}

/** An engine annotation the user just made → the POST body. Null for kinds we don't store. */
export function createFromEngine(
  a: EngineAnnotation,
  ctx: { documentId: number; pageIndex: number; clientId: string; quote?: string },
): AnnotationCreate | null {
  const kind = kindOf(a);
  const patch = patchFromEngine(a);
  if (!kind || !patch || ctx.pageIndex < 0) return null;
  return {
    client_id: ctx.clientId,
    document: ctx.documentId,
    page_index: ctx.pageIndex,
    ...patch,
    text: isTextMarkup(kind) ? (ctx.quote ?? "").slice(0, 10000) : "",
  };
}

/** What changed between the stored row and the engine's record; null when nothing did. */
export function changedFields(row: Pick<AnnotationRow, keyof AnnotationPatch>, patch: AnnotationPatch): Partial<AnnotationPatch> | null {
  const out: Partial<AnnotationPatch> = {};
  if (row.kind !== patch.kind) out.kind = patch.kind;
  if (JSON.stringify(row.rects) !== JSON.stringify(patch.rects)) out.rects = patch.rects;
  if (JSON.stringify(row.ink) !== JSON.stringify(patch.ink)) out.ink = patch.ink;
  if ((row.comment ?? "") !== patch.comment) out.comment = patch.comment;
  if (normaliseColor(row.color) !== patch.color) out.color = patch.color;
  if ((row.font_size ?? null) !== patch.font_size) out.font_size = patch.font_size;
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

/** Commenters and the document owner may post replies and resolve/reopen threads; viewers read only. */
export function canReplyComment(role: Role): boolean {
  return canAnnotate(role);
}

/** Authors may edit their own comment reply while they have commenter+ access. */
export function canEditComment(comment: Pick<AnnotationComment, "user">, meId: number | undefined, role: Role): boolean {
  return comment.user.id === meId && canAnnotate(role);
}

/** Authors (while commenter+) and the document owner may delete a comment reply. */
export function canDeleteComment(comment: Pick<AnnotationComment, "user">, meId: number | undefined, role: Role): boolean {
  return canEditComment(comment, meId, role) || role === "owner";
}

/** A stored row → the engine draft that recreates it. Others' annotations come in locked. */
export function draftFromRow(row: AnnotationRow, opts: { editable: boolean }): AnnotationDraft | null {
  const common = {
    nm: row.client_id,
    author: authorName(row.user),
    contents: row.comment || null,
    locked: !opts.editable,
    // A locked annotation's comment can still be typed in (the comments panel); this stops it.
    lockedContents: !opts.editable,
  };
  const color = normaliseColor(row.color);
  if (isTextMarkup(row.kind) && row.rects.length) {
    return { subtype: row.kind, quadPoints: row.rects.map(rectToQuad), color, ...common };
  }
  if ((row.kind === "ink" || row.kind === "ink_highlight") && row.ink.length) {
    const width = Math.max(...row.ink.map((s) => s.width));
    return {
      subtype: "ink",
      inkList: row.ink.map((s) => s.points.map(([x, y]) => ({ x, y }))),
      strokeWidth: width,
      color,
      ...(row.kind === "ink_highlight" ? { intent: INK_HIGHLIGHT_INTENT } : {}),
      ...common,
    };
  }
  if (!row.rects.length) return null;
  const [x0, y0, x1, y1] = row.rects[0];
  const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  if (row.kind === "note") {
    return { subtype: "text", rect: box, color, ...common };
  }
  if (row.kind === "area") {
    return { subtype: "square", rect: box, box, color, strokeWidth: AREA_STROKE_WIDTH, interiorColor: null, ...common };
  }
  if (row.kind === "freetext") {
    // A text box with no border or fill: only its text shows, in the row's colour.
    return {
      subtype: "free-text",
      rect: box,
      box,
      fontColor: normaliseColor(row.color, FREETEXT_DEFAULT_COLOR),
      fontSize: row.font_size || FREETEXT_DEFAULT_SIZE,
      color: "#000000",
      strokeWidth: 0,
      interiorColor: null,
      ...common,
      contents: row.comment ?? "",
    };
  }
  return null;
}

type PageRef = EngineAnnotation["page"];
type BundleItem = AnnotationBundle["items"][number];

/**
 * Stored rows → a bundle for `annotation.import(bundle, { attribution: 'restore' })`, which
 * keeps each row's author and dates. Items are rebuilt from our validated fields, never from
 * a stored engine record (that could carry actions or forged fields). `pages[i]` is the
 * engine's ref for page index i. Rows `locked(row)` names come in locked: the user can read
 * and select them, not change them. (The engine's `:self` scopes can't do this job: they bind
 * our code too, so polling couldn't apply someone else's edit or delete.)
 */
export function bundleFromRows(
  rows: readonly AnnotationRow[],
  pages: readonly { ref: PageRef; size: { width: number; height: number } }[],
  locked: (row: AnnotationRow) => boolean = () => false,
): AnnotationBundle {
  const items: BundleItem[] = [];
  const used = new Set<number>();
  rows.forEach((row) => {
    const page = pages[row.page_index];
    const draft = draftFromRow(row, { editable: !locked(row) });
    if (!page || !draft) return;
    used.add(row.page_index);
    const userId = String(row.user.id);
    const record = {
      ...draft,
      // A placeholder ref on the right page: the import gives every item its own object.
      ref: { kind: "baseIndex", page: page.ref, baseIndex: items.length },
      page: page.ref,
      rect: "rect" in draft && draft.rect ? draft.rect : boundsOf(row),
      opacity: 1,
      // Highlights and the highlighter pen multiply with the page, so text under them stays readable.
      blendMode: row.kind === "highlight" || row.kind === "ink_highlight" ? "multiply" : "normal",
      userId,
      createdBy: userId,
      modifiedBy: userId,
      createdAt: row.created_at,
      modifiedAt: row.updated_at,
    };
    items.push({ data: record as unknown as BundleItem["data"], resources: {} });
  });
  return {
    format: "embedpdf/annotations",
    version: 1,
    pages: [...used].sort((a, b) => a - b).map((i) => ({ page: pages[i].ref, position: i, size: pages[i].size })),
    items,
    resources: {},
  };
}

/** The box around a row's rects and ink points, as the engine's `rect`. */
export function boundsOf(row: Pick<AnnotationRow, "rects" | "ink">): { x: number; y: number; width: number; height: number } {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [x0, y0, x1, y1] of row.rects) {
    xs.push(x0, x1);
    ys.push(y0, y1);
  }
  for (const stroke of row.ink) {
    const pad = stroke.width / 2;
    for (const [x, y] of stroke.points) {
      xs.push(x - pad, x + pad);
      ys.push(y - pad, y + pad);
    }
  }
  if (!xs.length) return { x: 0, y: 0, width: 0, height: 0 };
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/** What polling found: rows to add to the engine, rows to replace in the engine, rows with only metadata (comments/resolved) changes, and client_ids to remove. */
export interface RowDiff {
  added: AnnotationRow[];
  changed: AnnotationRow[];
  metaChanged: AnnotationRow[];
  removed: string[];
}

function threadMetaSignature(row: AnnotationRow): string {
  const comments = row.comments ?? [];
  return JSON.stringify([
    row.resolved_at ?? null,
    row.resolved_by?.id ?? null,
    comments.map((c) => [c.id, c.body, c.edited_at ?? null]),
  ]);
}

/** Compare the rows we know with a fresh list from the server, by client_id, updated_at and thread metadata. */
export function diffRows(known: ReadonlyMap<string, AnnotationRow>, fresh: readonly AnnotationRow[]): RowDiff {
  const seen = new Set<string>();
  const added: AnnotationRow[] = [];
  const changed: AnnotationRow[] = [];
  const metaChanged: AnnotationRow[] = [];
  for (const row of fresh) {
    seen.add(row.client_id);
    const before = known.get(row.client_id);
    if (!before) added.push(row);
    else if (before.updated_at !== row.updated_at) changed.push(row);
    else if (threadMetaSignature(before) !== threadMetaSignature(row)) metaChanged.push(row);
  }
  const removed = [...known.keys()].filter((id) => !seen.has(id));
  return { added, changed, metaChanged, removed };
}

/** HTTP status from an axios-style error, if present. */
export function httpStatus(err: unknown): number | undefined {
  return (err as { response?: { status?: number } })?.response?.status;
}

/** True when the server answered 404 (e.g. an annotation already deleted on another device or tab). */
export function isNotFoundError(err: unknown): boolean {
  return httpStatus(err) === 404;
}

/**
 * True when a poll response started before a local mutation (create/update/delete) or while one
 * is still in flight, so applying the response could resurrect deleted annotations or revert edits.
 */
export function isPollStale(startGen: number, currentGen: number, inFlightCount: number): boolean {
  return startGen !== currentGen || inFlightCount > 0;
}

/** Strip rows currently in flight locally from a poll diff so stale snapshots never overwrite local writes. */
export function filterPollDiff(
  diff: RowDiff,
  inFlight: {
    creating: ReadonlySet<string>;
    deleting: ReadonlySet<string>;
    updating?: ReadonlySet<string>;
  },
): RowDiff {
  const updating = inFlight.updating ?? new Set<string>();
  return {
    added: diff.added.filter((row) => !inFlight.creating.has(row.client_id) && !inFlight.deleting.has(row.client_id)),
    changed: diff.changed.filter(
      (row) => !inFlight.creating.has(row.client_id) && !inFlight.deleting.has(row.client_id) && !updating.has(row.client_id),
    ),
    metaChanged: diff.metaChanged.filter((row) => !inFlight.deleting.has(row.client_id)),
    removed: diff.removed.filter((clientId) => !inFlight.creating.has(clientId) && !inFlight.deleting.has(clientId)),
  };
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
