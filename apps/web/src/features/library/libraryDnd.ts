/**
 * Pure, React-free helpers for the library's native HTML5 drag-and-drop (specs/library-revamp.md
 * §5.8): which items a drag carries, whether a folder accepts them, and the drag badge text.
 * Unit-tested in `libraryDnd.test.ts`; the React wiring lives in `useLibraryDnd.tsx`.
 */
import type { IndexFolder } from "../../lib/api";
import type { LibraryRow } from "./types";

/** Custom MIME type carrying `{ docs: number[], folders: number[], clips?: number[] }` as JSON. */
export const LIBRARY_DRAG_MIME = "application/x-paperpal-items";

/** How long a drag must hover a collapsed folder before it expands. */
export const DRAG_AUTO_EXPAND_MS = 600;

export interface DragPayload {
  docs: number[];
  folders: number[];
  clips?: number[];
}

export type DropRejection =
  /** Nothing to move. */
  | "empty"
  /** The destination is not one of the user's own folders. */
  | "not-owned"
  /** A dragged folder would land inside itself or one of its subfolders. */
  | "into-self"
  /** Every dragged item already sits in the destination. */
  | "already-here";

export interface DropContext {
  foldersById: ReadonlyMap<number, Pick<IndexFolder, "id" | "parent" | "my_role">>;
  /** `document id -> folder id` (null at the root). */
  docFolderById: ReadonlyMap<number, number | null>;
  /** `web clip (article) id -> folder id` (null at the root). */
  clipFolderById?: ReadonlyMap<number, number | null>;
  /** The folder itself plus all its descendants. */
  descendantFolderIds: (folderId: number) => ReadonlySet<number>;
}

function isPositiveIdList(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.every((n) => typeof n === "number" && Number.isInteger(n) && n > 0)
  );
}

export function encodeDragPayload(payload: DragPayload): string {
  const clips = payload.clips ?? [];
  return clips.length > 0
    ? JSON.stringify({ docs: payload.docs, folders: payload.folders, clips })
    : JSON.stringify({ docs: payload.docs, folders: payload.folders });
}

/** Parses a dropped payload, returning null for anything malformed or empty. */
export function decodeDragPayload(raw: string | null | undefined): DragPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { docs?: unknown; folders?: unknown; clips?: unknown } | null;
    if (!parsed || typeof parsed !== "object") return null;
    const docs = parsed.docs ?? [];
    const folders = parsed.folders ?? [];
    const clips = parsed.clips ?? [];
    if (!isPositiveIdList(docs) || !isPositiveIdList(folders) || !isPositiveIdList(clips)) {
      return null;
    }
    if (docs.length === 0 && folders.length === 0 && clips.length === 0) return null;
    const result: DragPayload = {
      docs: [...new Set(docs)],
      folders: [...new Set(folders)],
    };
    if (clips.length > 0) result.clips = [...new Set(clips)];
    return result;
  } catch {
    return null;
  }
}

/**
 * The items a drag that starts on `key` carries: the whole current selection when the row is
 * selected, otherwise that row alone. Only the user's own papers, articles, and folders can move,
 * so shared items are dropped; returns null when nothing movable remains.
 */
export function dragPayloadForRow(
  key: string,
  selectedKeys: ReadonlySet<string>,
  rowByKey: ReadonlyMap<string, LibraryRow>,
): DragPayload | null {
  const keys = selectedKeys.has(key) ? [...selectedKeys] : [key];
  const docs: number[] = [];
  const folders: number[] = [];
  const clips: number[] = [];
  for (const k of keys) {
    const row = rowByKey.get(k);
    if (!row) continue;
    if (row.kind === "doc" && row.doc.my_role === "owner") docs.push(row.doc.id);
    else if (row.kind === "folder" && row.folder.my_role === "owner") folders.push(row.folder.id);
    else if (row.kind === "webclip" && row.clip.my_role === "owner") clips.push(row.clip.id);
  }
  if (docs.length === 0 && folders.length === 0 && clips.length === 0) return null;
  return clips.length > 0 ? { docs, folders, clips } : { docs, folders };
}

/**
 * Why `payload` can't be dropped on `destFolderId` (null = the My Library root), or null when
 * the drop is valid. A drop is valid when the destination is owned, no dragged folder would go
 * inside itself, and at least one item would actually change folder.
 */
export function dropRejection(
  payload: DragPayload | null,
  destFolderId: number | null,
  ctx: DropContext,
): DropRejection | null {
  const clips = payload?.clips ?? [];
  if (!payload || (payload.docs.length === 0 && payload.folders.length === 0 && clips.length === 0)) {
    return "empty";
  }

  if (destFolderId !== null) {
    const dest = ctx.foldersById.get(destFolderId);
    if (!dest || dest.my_role !== "owner") return "not-owned";
    for (const fid of payload.folders) {
      if (fid === destFolderId || ctx.descendantFolderIds(fid).has(destFolderId)) {
        return "into-self";
      }
    }
  }

  const docMoves = payload.docs.some(
    (id) => (ctx.docFolderById.get(id) ?? null) !== destFolderId,
  );
  const folderMoves = payload.folders.some(
    (id) => (ctx.foldersById.get(id)?.parent ?? null) !== destFolderId,
  );
  const clipMoves = clips.some(
    (id) => (ctx.clipFolderById?.get(id) ?? null) !== destFolderId,
  );
  return docMoves || folderMoves || clipMoves ? null : "already-here";
}

/** Text for the drag badge: "Moving 1 paper", "Moving 1 article", "Moving 1 folder", "Moving 3 items". */
export function dragBadgeLabel(payload: DragPayload): string {
  const clipsCount = payload.clips?.length ?? 0;
  const total = payload.docs.length + payload.folders.length + clipsCount;
  if (total === 1) {
    if (payload.folders.length === 1) return "Moving 1 folder";
    if (clipsCount === 1) return "Moving 1 article";
    return "Moving 1 paper";
  }
  return `Moving ${total} items`;
}

/** True when a drag carries library items (our MIME type). */
export function isLibraryDrag(types: Iterable<string> | ArrayLike<string>): boolean {
  return Array.from(types).includes(LIBRARY_DRAG_MIME);
}

/** True when a drag carries files from the operating system (and not library items). */
export function isFileDrag(types: Iterable<string> | ArrayLike<string>): boolean {
  const list = Array.from(types);
  return list.includes("Files") && !list.includes(LIBRARY_DRAG_MIME);
}
