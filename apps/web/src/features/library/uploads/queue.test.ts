import { describe, expect, it } from "vitest";

import {
  INTERRUPTED_MESSAGE,
  LEGACY_STORAGE_KEY,
  READY_TTL_MS,
  chunk,
  countItems,
  itemsToSave,
  loadSaved,
  newItem,
  pollIds,
  queueReducer,
  readyTransitions,
  restoreItems,
  saveItems,
  stepOf,
  stepValueText,
  storageKey,
  summaryText,
  titleFromFileName,
  type StatusEntry,
  type UploadItem,
} from "./queue";

const NOW = "2026-11-29T12:00:00.000Z";

const item = (over: Partial<UploadItem> & { key: string }): UploadItem =>
  newItem({ fileName: `${over.key}.pdf`, ...over }, NOW);

const status = (id: number, s: string, over: Partial<StatusEntry> = {}): StatusEntry => ({
  id,
  status: s,
  progress: 0,
  error: "",
  note: "",
  ai_skipped: false,
  title: "",
  ...over,
});

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, v);
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

describe("queueReducer", () => {
  it("adds a batch first, in the order it was picked", () => {
    const old = [item({ key: "old" })];
    const next = queueReducer(old, { type: "add", items: [item({ key: "a" }), item({ key: "b" })] });
    expect(next.map((i) => i.key)).toEqual(["a", "b", "old"]);
  });

  it("adds or updates by docId, so one document never has two items", () => {
    const items = [item({ key: "a", docId: 7, phase: "failed", failedAt: "processing", error: "boom" })];
    // Retried from the inspector: track() updates the existing item.
    const tracked = queueReducer(items, { type: "track", docId: 7, key: "new", info: { title: "Paper" }, now: NOW });
    expect(tracked).toHaveLength(1);
    expect(tracked[0]).toMatchObject({ key: "a", phase: "processing", serverStatus: "pending", error: null, failedAt: null });

    // An add for the same document updates too.
    const added = queueReducer(tracked, { type: "add", items: [item({ key: "dup", docId: 7, title: "T" })] });
    expect(added).toHaveLength(1);
    expect(added[0].key).toBe("a");
  });

  it("tracks a document it doesn't know yet as processing", () => {
    const next = queueReducer([], {
      type: "track",
      docId: 3,
      key: "k",
      info: { title: "Known title", size: 10, folderId: 4 },
      now: NOW,
    });
    expect(next).toEqual([
      expect.objectContaining({ key: "k", docId: 3, title: "Known title", fileName: "Known title", size: 10, folderId: 4, phase: "processing" }),
    ]);
  });

  it("a docId arriving through patch drops another item already tracking that document", () => {
    const items = [item({ key: "tracked", docId: 9, phase: "processing" }), item({ key: "sending", phase: "uploading" })];
    const next = queueReducer(items, { type: "patch", key: "sending", patch: { docId: 9, phase: "processing" } });
    expect(next.map((i) => i.key)).toEqual(["sending"]);
  });

  it("applies poll answers: steps, title, ready with a note, failed", () => {
    const items = [
      item({ key: "a", docId: 1, phase: "processing", serverStatus: "pending" }),
      item({ key: "b", docId: 2, phase: "processing", serverStatus: "embeddings" }),
      item({ key: "c", docId: 3, phase: "processing", serverStatus: "ocr" }),
    ];
    const next = queueReducer(items, {
      type: "statuses",
      statuses: [
        status(1, "summarizing", { title: "Extracted Title" }),
        status(2, "completed", { note: "AI paused.", ai_skipped: true }),
        status(3, "failed", { error: "No text could be extracted" }),
      ],
      missing: [],
      now: NOW,
    });
    expect(next[0]).toMatchObject({ phase: "processing", serverStatus: "summarizing", title: "Extracted Title" });
    expect(next[1]).toMatchObject({ phase: "ready", note: "AI paused.", aiSkipped: true, finishedAt: NOW });
    expect(next[2]).toMatchObject({ phase: "failed", failedAt: "processing", error: "No text could be extracted" });
  });

  it("a failed document with no error still says why", () => {
    const next = queueReducer([item({ key: "a", docId: 1, phase: "processing" })], {
      type: "statuses",
      statuses: [status(1, "failed")],
      missing: [],
      now: NOW,
    });
    expect(next[0].error).toBe("Processing failed.");
  });

  it("removes missing documents quietly (deleted elsewhere)", () => {
    const items = [
      item({ key: "a", docId: 1, phase: "processing" }),
      item({ key: "b", docId: 2, phase: "ready" }),
      item({ key: "c", phase: "uploading" }),
    ];
    const next = queueReducer(items, { type: "statuses", statuses: [], missing: [1, 2], now: NOW });
    expect(next.map((i) => i.key)).toEqual(["c"]);
  });

  it("ignores a stale answer for an item that is no longer processing", () => {
    const items = [item({ key: "a", docId: 1, phase: "ready" })];
    const next = queueReducer(items, { type: "statuses", statuses: [status(1, "embeddings")], missing: [], now: NOW });
    expect(next[0].phase).toBe("ready");
  });

  it("forget and remove", () => {
    const items = [item({ key: "a", docId: 1 }), item({ key: "b", docId: 2 })];
    expect(queueReducer(items, { type: "forget", docId: 1 }).map((i) => i.key)).toEqual(["b"]);
    expect(queueReducer(items, { type: "remove", key: "b" }).map((i) => i.key)).toEqual(["a"]);
  });

  it("clearFinished keeps active items and failed papers (they still count against quotas)", () => {
    const items = [
      item({ key: "ready", phase: "ready", docId: 1 }),
      item({ key: "sendFail", phase: "failed", failedAt: "upload" }),
      item({ key: "procFail", phase: "failed", failedAt: "processing", docId: 2 }),
      item({ key: "proc", phase: "processing", docId: 3 }),
      item({ key: "up", phase: "uploading" }),
    ];
    expect(queueReducer(items, { type: "clearFinished" }).map((i) => i.key)).toEqual(["procFail", "proc", "up"]);
  });
});

describe("polling helpers", () => {
  it("polls only processing items with a document", () => {
    const items = [
      item({ key: "a", docId: 1, phase: "processing" }),
      item({ key: "b", docId: 2, phase: "failed", failedAt: "processing" }),
      item({ key: "c", docId: 3, phase: "ready" }),
      item({ key: "d", phase: "uploading" }),
      item({ key: "e", docId: 5, phase: "processing" }),
    ];
    expect(pollIds(items)).toEqual([1, 5]);
  });

  it("reports the items an answer makes ready, once", () => {
    const items = [
      item({ key: "a", docId: 1, phase: "processing" }),
      item({ key: "b", docId: 2, phase: "ready" }),
      item({ key: "c", docId: 3, phase: "processing" }),
    ];
    const ready = readyTransitions(items, [status(1, "completed", { title: "One" }), status(2, "completed"), status(3, "embeddings")]);
    expect(ready.map((i) => [i.key, i.title, i.phase])).toEqual([["a", "One", "ready"]]);
  });

  it("chunks ids for the 50-id cap", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 50)).toEqual([]);
  });
});

describe("steps", () => {
  const at = (over: Partial<UploadItem>) => item({ key: "x", ...over });

  it("maps the server status to one of four steps", () => {
    expect(stepOf(at({ phase: "queued" })).index).toBe(0);
    expect(stepOf(at({ phase: "uploading" })).index).toBe(0);
    expect(stepOf(at({ phase: "processing", serverStatus: "pending" }))).toEqual({ index: 1, label: "Queued" });
    expect(stepOf(at({ phase: "processing", serverStatus: "extracting" }))).toEqual({ index: 1, label: "Reading text" });
    expect(stepOf(at({ phase: "processing", serverStatus: "ocr" })).label).toBe("Running OCR (scanned PDF)");
    expect(stepOf(at({ phase: "processing", serverStatus: "metadata" })).index).toBe(2);
    expect(stepOf(at({ phase: "processing", serverStatus: "summarizing" }))).toEqual({ index: 2, label: "Summarising" });
    expect(stepOf(at({ phase: "processing", serverStatus: "embeddings" })).index).toBe(3);
    expect(stepOf(at({ phase: "ready" }))).toEqual({ index: 4, label: "Ready" });
    expect(stepOf(at({ phase: "ready", aiSkipped: true })).label).toBe("Ready · AI paused");
    expect(stepOf(at({ phase: "failed", failedAt: "upload" })).index).toBe(0);
  });

  it("describes the bar for screen readers", () => {
    expect(stepValueText(at({ phase: "processing", serverStatus: "summarizing" }))).toBe("Summarising, step 3 of 4");
    expect(stepValueText(at({ phase: "ready" }))).toBe("Ready");
  });
});

describe("summary", () => {
  it("counts and words the header", () => {
    const items = [
      item({ key: "a", phase: "uploading" }),
      item({ key: "b", phase: "processing", docId: 1 }),
      item({ key: "c", phase: "ready", docId: 2 }),
      item({ key: "d", phase: "ready", docId: 3 }),
      item({ key: "e", phase: "failed", failedAt: "processing", docId: 4 }),
    ];
    expect(countItems(items)).toEqual({ sending: 1, processing: 1, active: 2, ready: 2, failed: 1 });
    expect(summaryText(items)).toBe("Uploading 2 · 2 ready · 1 failed");
    expect(summaryText(items.slice(1, 3))).toBe("Processing 1 · 1 ready");
    expect(summaryText(items.slice(2, 4))).toBe("2 ready");
    expect(summaryText([])).toBe("No uploads");
  });

  it("makes a title from a file name", () => {
    expect(titleFromFileName("paper.final.pdf")).toBe("paper.final");
    expect(titleFromFileName("noext")).toBe("noext");
  });
});

describe("saving", () => {
  const now = Date.parse(NOW);

  it("saves items the server knows and items still being sent, per user", () => {
    const storage = new MemoryStorage();
    const items = [
      item({ key: "doc", docId: 1, phase: "processing" }),
      item({ key: "sending", phase: "uploading" }),
      item({ key: "notice", phase: "failed", failedAt: "upload", error: "Too large" }),
    ];
    expect(itemsToSave(items).map((i) => i.key)).toEqual(["doc", "sending"]);
    saveItems(storage, 5, items);
    expect([...storage.data.keys()]).toEqual([storageKey(5)]);
    expect(loadSaved(storage, 6, now)).toEqual([]); // another user sees nothing
    saveItems(storage, 5, []);
    expect(storage.data.size).toBe(0);
  });

  it("restores interrupted sends as failed and drops ready items older than a day", () => {
    const old = new Date(now - READY_TTL_MS - 1000).toISOString();
    const recent = new Date(now - 60_000).toISOString();
    const raw = JSON.stringify([
      item({ key: "sending", phase: "uploading", loaded: 500 }),
      item({ key: "queued", phase: "queued" }),
      item({ key: "stale", phase: "ready", docId: 1, finishedAt: old }),
      item({ key: "fresh", phase: "ready", docId: 2, finishedAt: recent }),
      item({ key: "proc", phase: "processing", docId: 3, serverStatus: "ocr" }),
      { key: "junk" },
      null,
    ]);
    const restored = restoreItems(raw, now);
    expect(restored.map((i) => i.key)).toEqual(["sending", "queued", "fresh", "proc"]);
    expect(restored[0]).toMatchObject({ phase: "failed", failedAt: "upload", error: INTERRUPTED_MESSAGE, loaded: 0 });
    expect(restored[1].phase).toBe("failed");
    expect(restored[3]).toMatchObject({ phase: "processing", serverStatus: "ocr" });
  });

  it("survives bad JSON and removes the old shared key", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_STORAGE_KEY, "[]");
    storage.setItem(storageKey(1), "{not json");
    expect(loadSaved(storage, 1, now)).toEqual([]);
    expect(storage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
    expect(restoreItems(JSON.stringify({ a: 1 }), now)).toEqual([]);
  });
});
