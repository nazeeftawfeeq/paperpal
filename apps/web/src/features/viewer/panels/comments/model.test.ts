import { describe, expect, it } from "vitest";
import type { AnnotationComment, AnnotationRow } from "../../annotations/sync";
import {
  computeUnreadThreadIds,
  countThreads,
  filterThreads,
  isCommentThread,
  isThreadUnread,
  latestOtherActivityAt,
} from "./model";

function makeComment(overrides: Partial<AnnotationComment> = {}): AnnotationComment {
  return {
    id: 1,
    annotation: 10,
    user: { id: 2, username: "bob", first_name: "Bob", last_name: "" },
    body: "Looks good",
    created_at: "2026-11-28T10:05:00Z",
    edited_at: null,
    ...overrides,
  };
}

function makeRow(overrides: Partial<AnnotationRow> = {}): AnnotationRow {
  return {
    id: 10,
    client_id: "ann-10",
    document: 1,
    user: { id: 1, username: "alice", first_name: "Alice", last_name: "" },
    kind: "highlight",
    page_index: 0,
    rects: [[72, 100, 300, 114]],
    ink: [],
    text: "attention mechanism",
    comment: "",
    color: "#FFD54F",
    font_size: null,
    tags: [],
    resolved_at: null,
    resolved_by: null,
    comments: [],
    sort_key: "000000:000100.00:000072.00",
    created_at: "2026-11-28T10:00:00Z",
    updated_at: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

describe("isCommentThread", () => {
  it("includes annotations with comments, replies, resolved state, or explicit focus", () => {
    expect(isCommentThread(makeRow())).toBe(false);
    expect(isCommentThread(makeRow({ comment: "Check this claim" }))).toBe(true);
    expect(isCommentThread(makeRow({ comments: [makeComment()] }))).toBe(true);
    expect(isCommentThread(makeRow({ resolved_at: "2026-11-28T11:00:00Z" }))).toBe(true);
    expect(isCommentThread(makeRow({ client_id: "ann-10" }), "ann-10")).toBe(true);
  });

  it("ignores freetext body unless it has replies, is resolved, or is focused", () => {
    const freetext = makeRow({ kind: "freetext", comment: "Text directly on page" });
    expect(isCommentThread(freetext)).toBe(false);
    expect(isCommentThread({ ...freetext, comments: [makeComment()] })).toBe(true);
    expect(isCommentThread(freetext, freetext.client_id)).toBe(true);
  });
});

describe("unread tracking", () => {
  it("marks activity from other users as unread until seen past its timestamp", () => {
    const row = makeRow({
      id: 10,
      user: { id: 1, username: "alice" },
      comment: "My initial comment",
      comments: [makeComment({ user: { id: 2, username: "bob" }, created_at: "2026-11-28T10:05:00Z" })],
    });
    // For Alice (id 1): Bob's reply is unread.
    expect(latestOtherActivityAt(row, 1)).toBe("2026-11-28T10:05:00Z");
    expect(isThreadUnread(row, 1, {})).toBe(true);
    expect(isThreadUnread(row, 1, { "10": "2026-11-28T10:04:00Z" })).toBe(true);
    expect(isThreadUnread(row, 1, { "10": "2026-11-28T10:05:00Z" })).toBe(false);
    expect(isThreadUnread(row, 1, { "10": "2026-11-28T10:10:00Z" })).toBe(false);

    // For Bob (id 2): Alice's initial comment is unread until seen.
    expect(latestOtherActivityAt(row, 2)).toBe("2026-11-28T10:00:00Z");
    expect(isThreadUnread(row, 2, {})).toBe(true);
    expect(isThreadUnread(row, 2, { "10": "2026-11-28T10:00:00Z" })).toBe(false);
  });

  it("never marks your own threads or resolved threads as unread", () => {
    const ownOnly = makeRow({
      id: 11,
      user: { id: 1, username: "alice" },
      comment: "Solo note",
      comments: [makeComment({ user: { id: 1, username: "alice" } })],
    });
    expect(isThreadUnread(ownOnly, 1, {})).toBe(false);

    const resolved = makeRow({
      id: 12,
      user: { id: 2, username: "bob" },
      comment: "Done",
      resolved_at: "2026-11-28T10:20:00Z",
    });
    expect(isThreadUnread(resolved, 1, {})).toBe(false);
    expect([...computeUnreadThreadIds([ownOnly, resolved], 1, {})]).toEqual([]);
  });
});

describe("countThreads and filterThreads", () => {
  const openThread = makeRow({
    id: 1,
    client_id: "c-1",
    text: "gradient descent",
    comment: "Need to verify convergence rate",
    comments: [makeComment({ body: "Checked theorem 2" })],
  });
  const resolvedThread = makeRow({
    id: 2,
    client_id: "c-2",
    page_index: 1,
    text: "baseline accuracy",
    comment: "Typo in table",
    resolved_at: "2026-11-28T12:00:00Z",
    resolved_by: { id: 1, username: "alice" },
  });
  const bareHighlight = makeRow({ id: 3, client_id: "c-3", comment: "", comments: [] });

  it("counts open, resolved and total threads excluding bare annotations", () => {
    expect(countThreads([openThread, resolvedThread, bareHighlight])).toEqual({ open: 1, resolved: 1, total: 2 });
    expect(countThreads([openThread, resolvedThread, bareHighlight], "c-3")).toEqual({ open: 2, resolved: 1, total: 3 });
  });

  it("filters by status and searches across quote, comment, replies and authors", () => {
    const all = [openThread, resolvedThread, bareHighlight];
    expect(filterThreads(all, "open", "").map((r) => r.id)).toEqual([1]);
    expect(filterThreads(all, "resolved", "").map((r) => r.id)).toEqual([2]);
    expect(filterThreads(all, "all", "").map((r) => r.id)).toEqual([1, 2]);
    expect(filterThreads(all, "all", "theorem bob").map((r) => r.id)).toEqual([1]);
    expect(filterThreads(all, "all", "typo").map((r) => r.id)).toEqual([2]);
    expect(filterThreads(all, "open", "typo")).toEqual([]);
  });
});
