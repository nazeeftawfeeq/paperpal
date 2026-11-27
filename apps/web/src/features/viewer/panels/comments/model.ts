/**
 * Pure filtering, unread-tracking and counting logic for the Comments panel (specs/viewer.md Phase 7).
 * Unit-tested in model.test.ts.
 */
import { authorName, type AnnotationRow } from "../../annotations/sync";

export type ThreadFilter = "open" | "resolved" | "all";
export type SeenMap = Record<string, string>;

const seenStorageKey = (userId: number, documentId: number) => `pp-viewer-comments-seen:${userId}:${documentId}`;

/**
 * Whether an annotation belongs in the Comments tab as a discussion thread:
 * - it has at least one reply, OR
 * - it has been resolved, OR
 * - it carries an initial comment (excluding `freetext`, whose `comment` is on-page text), OR
 * - the user explicitly opened a thread on it (`focusedClientId`) to post the first reply.
 */
export function isCommentThread(row: AnnotationRow, focusedClientId?: string | null): boolean {
  if ((row.comments?.length ?? 0) > 0) return true;
  if (row.resolved_at) return true;
  if (row.kind !== "freetext" && row.comment.trim().length > 0) return true;
  if (focusedClientId && row.client_id === focusedClientId) return true;
  return false;
}

/**
 * The latest ISO timestamp of activity by *another* user on this thread (a reply by someone
 * else, or an initial comment on an annotation created by someone else). Returns null if the
 * current user authored everything on the thread.
 */
export function latestOtherActivityAt(row: AnnotationRow, meId: number | undefined): string | null {
  let latestMs = -Infinity;
  let latestIso: string | null = null;
  const consider = (iso: string | null | undefined) => {
    if (!iso) return;
    const ms = Date.parse(iso);
    if (Number.isFinite(ms) && ms > latestMs) {
      latestMs = ms;
      latestIso = iso;
    }
  };
  if (row.kind !== "freetext" && row.comment.trim().length > 0 && row.user.id !== meId) {
    consider(row.created_at);
  }
  for (const c of row.comments ?? []) {
    if (c.user.id !== meId) consider(c.created_at);
  }
  return latestIso;
}

/**
 * Whether a thread has unread activity for `meId`. Resolved threads never show unread dots;
 * an open thread is unread when another user's latest activity is newer than the saved seen
 * timestamp (or has never been seen).
 */
export function isThreadUnread(
  row: AnnotationRow,
  meId: number | undefined,
  seen: Readonly<SeenMap>,
): boolean {
  if (row.resolved_at) return false;
  const latest = latestOtherActivityAt(row, meId);
  if (!latest) return false;
  const seenAt = seen[String(row.id)];
  if (!seenAt) return true;
  const latestMs = Date.parse(latest);
  const seenMs = Date.parse(seenAt);
  if (!Number.isFinite(seenMs)) return true;
  return latestMs > seenMs;
}

/** Compute the set of annotation IDs that currently have unread comment activity. */
export function computeUnreadThreadIds(
  rows: readonly AnnotationRow[],
  meId: number | undefined,
  seen: Readonly<SeenMap>,
): Set<number> {
  const unread = new Set<number>();
  for (const row of rows) {
    if (isThreadUnread(row, meId, seen)) unread.add(row.id);
  }
  return unread;
}

export interface ThreadCounts {
  open: number;
  resolved: number;
  total: number;
}

/** Counts of open, resolved and total comment threads across the document. */
export function countThreads(rows: readonly AnnotationRow[], focusedClientId?: string | null): ThreadCounts {
  let open = 0;
  let resolved = 0;
  for (const row of rows) {
    if (!isCommentThread(row, focusedClientId)) continue;
    if (row.resolved_at) resolved += 1;
    else open += 1;
  }
  return { open, resolved, total: open + resolved };
}

/** Filter comment threads by open/resolved/all and multi-word text search, preserving reading order. */
export function filterThreads(
  rows: readonly AnnotationRow[],
  filter: ThreadFilter,
  query: string,
  focusedClientId?: string | null,
): AnnotationRow[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out: AnnotationRow[] = [];
  for (const row of rows) {
    if (!isCommentThread(row, focusedClientId)) continue;
    if (filter === "open" && row.resolved_at) continue;
    if (filter === "resolved" && !row.resolved_at) continue;
    if (terms.length > 0) {
      const haystack = [
        row.text,
        row.comment,
        authorName(row.user),
        ...(row.comments ?? []).flatMap((c) => [c.body, authorName(c.user)]),
      ]
        .join(" ")
        .toLowerCase();
      if (!terms.every((t) => haystack.includes(t))) continue;
    }
    out.push(row);
  }
  return out;
}

/** Load persisted per-thread last-seen timestamps from localStorage. */
export function readSeenMap(userId: number, documentId: number): SeenMap {
  try {
    const raw = localStorage.getItem(seenStorageKey(userId, documentId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: SeenMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist per-thread last-seen timestamps to localStorage. */
export function writeSeenMap(userId: number, documentId: number, seen: Readonly<SeenMap>): void {
  try {
    localStorage.setItem(seenStorageKey(userId, documentId), JSON.stringify(seen));
  } catch {
    /* ignore storage quota or private-mode errors */
  }
}
