import { describe, expect, it } from "vitest";

import type { UsageSummary } from "../../../lib/api";
import {
  INTERRUPTED_MESSAGE,
  LEGACY_STORAGE_KEY,
  MB,
  READY_TTL_MS,
  batchUploads,
  checkFilesBeforeUpload,
  chunk,
  countItems,
  distributeBatchLoaded,
  formatUploadBytes,
  isReadable,
  itemsToSave,
  loadSaved,
  newItem,
  pendingTotals,
  placeholderItemsForView,
  pollIds,
  queueReducer,
  readyTransitions,
  restoreItems,
  saveItems,
  scaleLoaded,
  stepOf,
  stepValueText,
  storageKey,
  summaryText,
  titleFromFileName,
  uploadPercent,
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

describe("batchUploads (folder uploads under the request size limit)", () => {
  const size = (n: number) => n;

  it("splits by file count when the files are small", () => {
    const files = Array.from({ length: 25 }, () => 1);
    expect(batchUploads(files, 20, 90 * MB, size).map((b) => b.length)).toEqual([20, 5]);
  });

  it("splits by total bytes, keeping the order", () => {
    const files = [30, 30, 30, 30, 10].map((mb) => mb * MB);
    const batches = batchUploads(files, 20, 90 * MB, size);
    expect(batches.map((b) => b.map((f) => f / MB))).toEqual([[30, 30, 30], [30, 10]]);
    expect(batches.flat()).toEqual(files);
  });

  it("fills a batch up to exactly the cap", () => {
    expect(batchUploads([45 * MB, 45 * MB, 1], 20, 90 * MB, size).map((b) => b.length)).toEqual([2, 1]);
  });

  it("sends a file bigger than the cap on its own", () => {
    const batches = batchUploads([1, 100 * MB, 1], 20, 90 * MB, size);
    expect(batches.map((b) => b.length)).toEqual([1, 1, 1]);
    expect(batches[1]).toEqual([100 * MB]);
  });

  it("applies both limits at once", () => {
    const files = Array.from({ length: 7 }, () => 20 * MB);
    expect(batchUploads(files, 3, 50 * MB, size).map((b) => b.length)).toEqual([2, 2, 2, 1]);
  });

  it("handles empty lists and nonsense limits", () => {
    expect(batchUploads([], 20, 90 * MB, size)).toEqual([]);
    expect(batchUploads([1, 2, 3], 0, 0, size)).toEqual([[1], [2], [3]]);
    expect(batchUploads([1, 2, 3], 20, 0, size)).toEqual([[1, 2, 3]]);
  });
});

describe("steps", () => {
  const at = (over: Partial<UploadItem>) => item({ key: "x", ...over });

  it("maps the server status to one of four steps", () => {
    expect(stepOf(at({ phase: "queued" })).index).toBe(0);
    expect(stepOf(at({ phase: "uploading" })).index).toBe(0);
    expect(stepOf(at({ phase: "uploading", loaded: 4.2 * MB, size: 11 * MB }))).toEqual({
      index: 0,
      label: "Uploading 4.2 of 11 MB",
    });
    expect(stepOf(at({ phase: "processing", serverStatus: "pending" }))).toEqual({ index: 1, label: "Queued" });
    expect(stepOf(at({ phase: "processing", serverStatus: "extracting" }))).toEqual({ index: 1, label: "Reading text" });
    expect(stepOf(at({ phase: "processing", serverStatus: "ocr" })).label).toBe("Running OCR (scanned PDF)");
    expect(stepOf(at({ phase: "processing", serverStatus: "metadata" })).index).toBe(2);
    expect(stepOf(at({ phase: "processing", serverStatus: "summarizing" }))).toEqual({ index: 2, label: "Summarising" });
    expect(stepOf(at({ phase: "processing", serverStatus: "embeddings" })).index).toBe(3);
    expect(stepOf(at({ phase: "ready" }))).toEqual({ index: 4, label: "Ready" });
    expect(stepOf(at({ phase: "ready", aiSkipped: true })).label).toBe("Ready · AI paused");
    expect(stepOf(at({ phase: "ready", note: "First 60 pages indexed." })).label).toBe(
      "Ready · First 60 pages indexed.",
    );
    expect(stepOf(at({ phase: "failed", failedAt: "upload" })).index).toBe(0);
  });

  it("describes the bar for screen readers", () => {
    expect(stepValueText(at({ phase: "uploading", loaded: 38, size: 100 }))).toBe("Uploading, 38%");
    expect(stepValueText(at({ phase: "uploading", loaded: 0, size: 0 }))).toBe("Uploading, step 1 of 4");
    expect(stepValueText(at({ phase: "processing", serverStatus: "summarizing" }))).toBe("Summarising, step 3 of 4");
    expect(stepValueText(at({ phase: "ready" }))).toBe("Ready");
  });

  it("marks papers readable from metadata onwards", () => {
    expect(isReadable(at({ phase: "uploading", docId: null }))).toBe(false);
    expect(isReadable(at({ phase: "processing", docId: 1, serverStatus: "pending" }))).toBe(false);
    expect(isReadable(at({ phase: "processing", docId: 1, serverStatus: "extracting" }))).toBe(false);
    expect(isReadable(at({ phase: "processing", docId: 1, serverStatus: "ocr" }))).toBe(false);
    expect(isReadable(at({ phase: "processing", docId: 1, serverStatus: "metadata" }))).toBe(true);
    expect(isReadable(at({ phase: "processing", docId: 1, serverStatus: "summarizing" }))).toBe(true);
    expect(isReadable(at({ phase: "processing", docId: 1, serverStatus: "embeddings" }))).toBe(true);
    expect(isReadable(at({ phase: "ready", docId: 1 }))).toBe(true);
    expect(isReadable(at({ phase: "ready", docId: null }))).toBe(false);
    expect(isReadable(at({ phase: "failed", docId: 1, failedAt: "processing" }))).toBe(false);
  });
});

describe("byte progress", () => {
  it("scales axios multipart bytes onto file size and distributes across a batch", () => {
    expect(scaleLoaded(550, 1100, 1000)).toBe(500);
    expect(scaleLoaded(1500, 1100, 1000)).toBe(1000);
    expect(scaleLoaded(400, 0, 1000)).toBe(400);
    expect(scaleLoaded(0, 1000, 0)).toBe(0);

    expect(distributeBatchLoaded([100, 300, 600], 500, 1000)).toEqual([50, 150, 300]);
    expect(distributeBatchLoaded([100, 300], 200, 0)).toEqual([50, 150]);
    expect(distributeBatchLoaded([0, 0], 100, 100)).toEqual([0, 0]);
  });

  it("formats upload bytes and percent cleanly", () => {
    expect(formatUploadBytes(4.2 * MB, 11 * MB)).toBe("4.2 of 11 MB");
    expect(formatUploadBytes(512 * 1024, 1024 * 512)).toBe("512 of 512 KB");
    expect(formatUploadBytes(120, 500)).toBe("120 of 500 B");
    expect(uploadPercent({ loaded: 380, size: 1000 })).toBe(38);
    expect(uploadPercent({ loaded: 0, size: 0 })).toBeNull();
  });

  it("progress action updates only uploading items and keeps reference on no-op", () => {
    const items = [
      item({ key: "up", phase: "uploading", size: 1000, loaded: 0 }),
      item({ key: "proc", phase: "processing", docId: 1, size: 1000, loaded: 0 }),
    ];
    const next = queueReducer(items, {
      type: "progress",
      updates: [
        { key: "up", loaded: 400 },
        { key: "proc", loaded: 400 },
      ],
    });
    expect(next[0].loaded).toBe(400);
    expect(next[1].loaded).toBe(0);
    expect(queueReducer(next, { type: "progress", updates: [{ key: "up", loaded: 400 }] })).toBe(next);
  });
});

function fakeFile(name: string, size: number, type = "application/pdf"): File {
  const f = new File([""], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

function fakeUsage(over: Partial<{
  exempt: boolean;
  uploadsEnabled: boolean;
  uploadsMessage: string | null;
  maxUploadMb: number;
  docsRemaining: number | null;
  docsLimit: number | null;
  storageRemaining: number | null;
  storageLimit: number | null;
}> = {}): UsageSummary {
  const q = { used: 0, limit: 30, remaining: 30, period: "day" as const };
  return {
    date: "2026-11-29",
    resets_at: "2026-11-30T00:00:00Z",
    exempt: over.exempt ?? false,
    shared_pool: false,
    ai: { enabled: true, reason: null, message: null },
    uploads: {
      enabled: over.uploadsEnabled ?? true,
      reason: over.uploadsEnabled === false ? "disabled" : null,
      message: over.uploadsMessage ?? null,
    },
    quotas: {
      ai_questions: q,
      voice: q,
      clips: q,
      documents: {
        used: 0,
        limit: over.docsLimit !== undefined ? over.docsLimit : 15,
        remaining: over.docsRemaining !== undefined ? over.docsRemaining : 15,
        period: "total",
      },
      storage: {
        used: 0,
        limit: over.storageLimit !== undefined ? over.storageLimit : 100 * MB,
        remaining: over.storageRemaining !== undefined ? over.storageRemaining : 100 * MB,
        period: "total",
        unit: "bytes",
      },
      ocr_pages: { used: 0, limit: 100, remaining: 100, period: "total" },
    },
    limits: {
      max_upload_mb: over.maxUploadMb ?? 20,
      max_bulk_files: 20,
      max_bulk_mb: 90,
      max_pages_per_doc: 60,
      max_query_chars: 1000,
      max_voice_seconds: 30,
      max_voice_mb: 1,
    },
  };
}

describe("checkFilesBeforeUpload", () => {
  it("refuses demo and paused uploads without admitting anything", () => {
    const entries = [{ file: fakeFile("a.pdf", 100) }];
    const demo = checkFilesBeforeUpload(entries, { usage: fakeUsage(), isDemo: true });
    expect(demo.admitted).toHaveLength(0);
    expect(demo.refused[0].reason).toMatch(/demo/i);

    const paused = checkFilesBeforeUpload(entries, {
      usage: fakeUsage({ uploadsEnabled: false, uploadsMessage: "Uploads paused." }),
      isDemo: false,
    });
    expect(paused.admitted).toHaveLength(0);
    expect(paused.refused[0].reason).toBe("Uploads paused.");
  });

  it("refuses non-PDFs and files larger than max_upload_mb while admitting valid ones", () => {
    const entries = [
      { file: fakeFile("notes.txt", 100, "text/plain") },
      { file: fakeFile("huge.pdf", 25 * MB) },
      { file: fakeFile("ok.pdf", 2 * MB) },
    ];
    const res = checkFilesBeforeUpload(entries, { usage: fakeUsage({ maxUploadMb: 20 }), isDemo: false });
    expect(res.admitted.map((e) => e.file.name)).toEqual(["ok.pdf"]);
    expect(res.refused.map((r) => [r.name, r.code])).toEqual([
      ["notes.txt", "not_a_pdf"],
      ["huge.pdf", "file_too_large"],
    ]);
  });

  it("enforces remaining documents and storage quotas including pending uploads", () => {
    const entries = [
      { file: fakeFile("one.pdf", 4 * MB) },
      { file: fakeFile("too-big-for-room.pdf", 8 * MB) },
      { file: fakeFile("fits.pdf", 2 * MB) },
      { file: fakeFile("over-doc-limit.pdf", 1 * MB) },
    ];
    // 3 doc slots left, 1 already in flight -> 2 slots; 10 MB left, 3 MB in flight -> 7 MB left.
    const res = checkFilesBeforeUpload(entries, {
      usage: fakeUsage({ docsRemaining: 3, docsLimit: 15, storageRemaining: 10 * MB, storageLimit: 100 * MB }),
      isDemo: false,
      pendingDocs: 1,
      pendingBytes: 3 * MB,
    });
    expect(res.admitted.map((e) => e.file.name)).toEqual(["one.pdf", "fits.pdf"]);
    expect(res.refused.map((r) => [r.name, r.code])).toEqual([
      ["too-big-for-room.pdf", "quota_exceeded"],
      ["over-doc-limit.pdf", "quota_exceeded"],
    ]);
  });

  it("skips per-user quotas for exempt (staff) users and still checks max_upload_mb", () => {
    const entries = [
      { file: fakeFile("a.pdf", 2 * MB) },
      { file: fakeFile("b.pdf", 25 * MB) },
    ];
    const res = checkFilesBeforeUpload(entries, {
      usage: fakeUsage({ exempt: true, docsRemaining: 0, storageRemaining: 0, maxUploadMb: 20 }),
      isDemo: false,
    });
    expect(res.admitted.map((e) => e.file.name)).toEqual(["a.pdf"]);
    expect(res.refused.map((r) => r.name)).toEqual(["b.pdf"]);
  });

  it("sums pending queued and uploading items", () => {
    const totals = pendingTotals([
      item({ key: "q", phase: "queued", size: 100 }),
      item({ key: "u", phase: "uploading", size: 250 }),
      item({ key: "p", phase: "processing", docId: 1, size: 900 }),
    ]);
    expect(totals).toEqual({ pendingDocs: 2, pendingBytes: 350 });
  });
});

describe("placeholderItemsForView", () => {
  const items = [
    item({ key: "root-up", phase: "uploading", folderId: null, title: "Alpha" }),
    item({ key: "f5-proc", phase: "processing", docId: 10, folderId: 5, title: "Beta" }),
    item({ key: "f6-proc", phase: "processing", docId: 14, folderId: 6, title: "Gamma Café" }),
    item({ key: "f5-dup", phase: "processing", docId: 11, folderId: 5, title: "Already Listed" }),
    item({ key: "f5-ready", phase: "ready", docId: 12, folderId: 5, title: "Done" }),
    item({ key: "f5-fail", phase: "failed", failedAt: "processing", docId: 13, folderId: 5, title: "Broken" }),
  ];

  it("shows active items matching the folder and hides ones already terminal in the index", () => {
    const out = placeholderItemsForView(items, {
      route: { kind: "folder", folderId: 5 },
      existingDocIds: new Set([11]),
    });
    expect(out.map((i) => i.key)).toEqual(["f5-proc"]);

    const withSubfolders = placeholderItemsForView(items, {
      route: { kind: "folder", folderId: 5 },
      existingDocIds: new Set([11]),
      includeSubfolders: true,
      descendantFolderIds: new Set([5, 6]),
    });
    expect(withSubfolders.map((i) => i.key)).toEqual(["f5-proc", "f6-proc"]);
  });

  it("shows root uploads at /library, all active uploads in Recent, and none in Shared/Reading/Attention/Clips", () => {
    expect(
      placeholderItemsForView(items, {
        route: { kind: "library" },
        existingDocIds: new Set([11]),
      }).map((i) => i.key),
    ).toEqual(["root-up"]);

    expect(
      placeholderItemsForView(items, {
        route: { kind: "library" },
        existingDocIds: new Set([11]),
        includeSubfolders: true,
      }).map((i) => i.key),
    ).toEqual(["root-up", "f5-proc", "f6-proc"]);

    expect(
      placeholderItemsForView(items, {
        route: { kind: "recent" },
        existingDocIds: new Set([11]),
      }).map((i) => i.key),
    ).toEqual(["root-up", "f5-proc", "f6-proc"]);

    for (const kind of ["shared", "reading", "attention", "clips"] as const) {
      expect(
        placeholderItemsForView(items, {
          route: { kind },
          existingDocIds: new Set(),
        }),
      ).toEqual([]);
    }
  });

  it("matches accent-folded search queries and respects folder scope", () => {
    expect(
      placeholderItemsForView(items, {
        route: { kind: "library" },
        existingDocIds: new Set(),
        query: "cafe",
      }).map((i) => i.key),
    ).toEqual(["f6-proc"]);

    expect(
      placeholderItemsForView(items, {
        route: { kind: "folder", folderId: 5 },
        existingDocIds: new Set(),
        query: "beta",
        inFolderScope: true,
        descendantFolderIds: new Set([5]),
      }).map((i) => i.key),
    ).toEqual(["f5-proc"]);

    expect(
      placeholderItemsForView(items, {
        route: { kind: "folder", folderId: 5 },
        existingDocIds: new Set(),
        query: "alpha",
        inFolderScope: true,
        descendantFolderIds: new Set([5]),
      }),
    ).toEqual([]);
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
