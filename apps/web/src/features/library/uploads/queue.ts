/**
 * The upload queue's pure parts (specs/uploads.md §2.1): the item shape, the reducer, the
 * mapping from the server's processing status to the tray's four steps, byte progress math,
 * pre-flight validation, placeholder-row selection, and saving the list per user.
 * `contexts/UploadQueueContext.tsx` runs it (sending, polling, retry and cancel).
 */
import type { UsageSummary } from "../../../lib/api";
import { foldForSearch, type LibraryRoute } from "../libraryIndex";
import { isPdfFile } from "../libraryUtils";
import type { SkippedUpload } from "../uploadMessages";

export const MB = 1024 * 1024;
export const DEFAULT_MAX_BULK_FILES = 20;
/** PDF megabytes per `bulk_upload` request (`MAX_BULK_MB`), under Cloudflare's 100 MB body limit. */
export const DEFAULT_MAX_BULK_MB = 90;
export const MAX_CONCURRENT_UPLOADS = 3;

/** The server's processing steps while a document isn't finished (`tasks.update_status`). */
export type ServerStatus = "pending" | "extracting" | "ocr" | "metadata" | "summarizing" | "embeddings";

export type UploadPhase =
  | "queued" // waiting for a slot (client)
  | "uploading" // bytes in flight (client)
  | "processing" // server step in `serverStatus`
  | "ready" // completed
  | "failed"; // see `failedAt`

export interface UploadItem {
  /** Client id, stable before the server id exists. */
  key: string;
  /** Set when the upload request returns. */
  docId: number | null;
  fileName: string;
  /** The file name, upgraded to the extracted title once known. */
  title: string;
  size: number;
  /** Target folder (the folder a folder upload went into, until the server says where). */
  folderId: number | null;
  phase: UploadPhase;
  /** Bytes sent while uploading. */
  loaded: number;
  serverStatus: ServerStatus | null;
  failedAt: "upload" | "processing" | null;
  /** The server's `detail` / `processing_error`, never axios's own text. */
  error: string | null;
  /** `processing_note` on a ready item (pages left out, AI paused). */
  note: string | null;
  /** The AI steps were skipped (AI off or over budget). */
  aiSkipped: boolean;
  /** ISO times. */
  startedAt: string;
  finishedAt: string | null;
}

/** One entry of GET documents/processing_statuses/. */
export interface StatusEntry {
  id: number;
  status: ServerStatus | "completed" | "failed" | string;
  progress: number;
  error: string;
  note: string;
  ai_skipped: boolean;
  title: string;
}

/** What `track` needs to add a document the queue doesn't know yet. */
export interface TrackInfo {
  title: string;
  size?: number;
  folderId?: number | null;
  fileName?: string;
}

export type QueueAction =
  | { type: "add"; items: UploadItem[] }
  | { type: "patch"; key: string; patch: Partial<UploadItem> }
  | { type: "progress"; updates: Array<{ key: string; loaded: number }> }
  | { type: "track"; docId: number; info: TrackInfo; key: string; now: string }
  | { type: "statuses"; statuses: StatusEntry[]; missing: number[]; now: string }
  | { type: "remove"; key: string }
  | { type: "forget"; docId: number }
  | { type: "clearFinished" };

const SERVER_STATUSES: readonly ServerStatus[] = [
  "pending",
  "extracting",
  "ocr",
  "metadata",
  "summarizing",
  "embeddings",
];

export function isServerStatus(s: unknown): s is ServerStatus {
  return typeof s === "string" && (SERVER_STATUSES as readonly string[]).includes(s);
}

export function newItem(fields: Partial<UploadItem> & Pick<UploadItem, "key" | "fileName">, now: string): UploadItem {
  return {
    docId: null,
    title: fields.fileName,
    size: 0,
    folderId: null,
    phase: "queued",
    loaded: 0,
    serverStatus: null,
    failedAt: null,
    error: null,
    note: null,
    aiSkipped: false,
    startedAt: now,
    finishedAt: null,
    ...fields,
  };
}

/** What a status entry says about an item that is processing. */
export function applyStatus(item: UploadItem, entry: StatusEntry, now: string): UploadItem {
  const title = entry.title?.trim() || item.title;
  if (entry.status === "completed") {
    return {
      ...item,
      title,
      phase: "ready",
      serverStatus: null,
      failedAt: null,
      error: null,
      note: entry.note?.trim() || null,
      aiSkipped: Boolean(entry.ai_skipped),
      finishedAt: item.finishedAt ?? now,
    };
  }
  if (entry.status === "failed") {
    return {
      ...item,
      title,
      phase: "failed",
      serverStatus: null,
      failedAt: "processing",
      error: entry.error?.trim() || "Processing failed.",
      finishedAt: item.finishedAt ?? now,
    };
  }
  return {
    ...item,
    title,
    phase: "processing",
    serverStatus: isServerStatus(entry.status) ? entry.status : "pending",
  };
}

/** Put `incoming` into `items`: an item for a document already listed updates that one (one item per document). */
function upsertByDoc(items: UploadItem[], incoming: UploadItem): UploadItem[] {
  if (incoming.docId !== null) {
    const i = items.findIndex((x) => x.docId === incoming.docId);
    if (i !== -1) {
      const next = items.slice();
      next[i] = { ...items[i], ...incoming, key: items[i].key };
      return next;
    }
  }
  if (items.some((x) => x.key === incoming.key)) {
    return items.map((x) => (x.key === incoming.key ? { ...x, ...incoming } : x));
  }
  return [incoming, ...items];
}

export function queueReducer(items: UploadItem[], action: QueueAction): UploadItem[] {
  switch (action.type) {
    case "add": {
      // Newest batch first, each batch in the order it was picked.
      let next = items;
      for (const item of [...action.items].reverse()) next = upsertByDoc(next, item);
      return next;
    }
    case "patch": {
      const target = items.find((x) => x.key === action.key);
      if (!target) return items;
      const docId = action.patch.docId;
      // A document id arriving for this item: drop any other item already tracking that document.
      const rest =
        docId != null ? items.filter((x) => x.key === action.key || x.docId !== docId) : items;
      return rest.map((x) => (x.key === action.key ? { ...x, ...action.patch } : x));
    }
    case "progress": {
      if (!action.updates.length) return items;
      const byKey = new Map(action.updates.map((u) => [u.key, u.loaded]));
      let changed = false;
      const next = items.map((x) => {
        if (x.phase !== "uploading") return x;
        const loaded = byKey.get(x.key);
        if (loaded === undefined || loaded === x.loaded) return x;
        changed = true;
        return { ...x, loaded };
      });
      return changed ? next : items;
    }
    case "track": {
      const existing = items.find((x) => x.docId === action.docId);
      if (existing) {
        return items.map((x) =>
          x.key === existing.key
            ? {
                ...x,
                phase: "processing",
                serverStatus: "pending",
                failedAt: null,
                error: null,
                note: null,
                aiSkipped: false,
                finishedAt: null,
              }
            : x,
        );
      }
      const { title, size = 0, folderId = null, fileName = title } = action.info;
      return [
        newItem(
          {
            key: action.key,
            docId: action.docId,
            fileName,
            title,
            size,
            folderId,
            phase: "processing",
            serverStatus: "pending",
          },
          action.now,
        ),
        ...items,
      ];
    }
    case "statuses": {
      const byId = new Map(action.statuses.map((s) => [s.id, s]));
      const missing = new Set(action.missing);
      return items
        .filter((x) => x.docId === null || !missing.has(x.docId))
        .map((x) => {
          // Only processing items are polled; a later local change (retry, cancel) wins over a stale answer.
          if (x.phase !== "processing" || x.docId === null) return x;
          const entry = byId.get(x.docId);
          return entry ? applyStatus(x, entry, action.now) : x;
        });
    }
    case "remove":
      return items.filter((x) => x.key !== action.key);
    case "forget":
      return items.filter((x) => x.docId !== action.docId);
    case "clearFinished":
      // A paper that failed processing still counts against the quotas: it stays until deleted or retried.
      return items.filter((x) => isActive(x) || isFailedProcessing(x));
    default:
      return items;
  }
}

export const isActive = (i: UploadItem) =>
  i.phase === "queued" || i.phase === "uploading" || i.phase === "processing";
export const isSending = (i: UploadItem) => i.phase === "queued" || i.phase === "uploading";
export const isFailedProcessing = (i: UploadItem) => i.phase === "failed" && i.failedAt === "processing";
export const isFinished = (i: UploadItem) => !isActive(i) && !isFailedProcessing(i);

/** Steps where OCR is done and the PDF file on disk is final, so the viewer can open it now. */
const READABLE_STATUSES: ReadonlySet<ServerStatus> = new Set([
  "metadata",
  "summarizing",
  "embeddings",
]);

/** Whether the paper can already be opened in the viewer (from `metadata` onwards, or `ready`). */
export function isReadable(item: UploadItem): boolean {
  if (item.docId === null) return false;
  if (item.phase === "ready") return true;
  return item.phase === "processing" && item.serverStatus !== null && READABLE_STATUSES.has(item.serverStatus);
}

/** Count and byte size of items still queued or uploading (not yet in server usage). */
export function pendingTotals(items: UploadItem[]): { pendingDocs: number; pendingBytes: number } {
  let pendingDocs = 0;
  let pendingBytes = 0;
  for (const item of items) {
    if (isSending(item)) {
      pendingDocs += 1;
      pendingBytes += Math.max(0, item.size);
    }
  }
  return { pendingDocs, pendingBytes };
}

/** The ids to poll: every item the server is still processing. */
export function pollIds(items: UploadItem[]): number[] {
  return items.filter((i) => i.phase === "processing" && i.docId !== null).map((i) => i.docId as number);
}

/** The items a poll answer moves from processing to ready (the queue's `ready` event). */
export function readyTransitions(items: UploadItem[], statuses: StatusEntry[]): UploadItem[] {
  const now = new Date().toISOString();
  const out: UploadItem[] = [];
  for (const entry of statuses) {
    if (entry.status !== "completed") continue;
    const item = items.find((i) => i.docId === entry.id && i.phase === "processing");
    if (item) out.push(applyStatus(item, entry, now));
  }
  return out;
}

/* ---------------- Steps ---------------- */

export const STEP_NAMES = ["Upload", "Read", "Summarise", "Index"] as const;
export const STEP_COUNT = STEP_NAMES.length;

export interface UploadStep {
  /** 0–3: the current step; STEP_COUNT once everything is done. */
  index: number;
  label: string;
}

const SERVER_STEP: Record<ServerStatus, UploadStep> = {
  pending: { index: 1, label: "Queued" },
  extracting: { index: 1, label: "Reading text" },
  ocr: { index: 1, label: "Running OCR (scanned PDF)" },
  metadata: { index: 2, label: "Finding title and authors" },
  summarizing: { index: 2, label: "Summarising" },
  embeddings: { index: 3, label: "Indexing for search" },
};

export function stepOf(item: UploadItem): UploadStep {
  switch (item.phase) {
    case "queued":
      return { index: 0, label: "Waiting to upload" };
    case "uploading":
      return {
        index: 0,
        label: item.size > 0 ? `Uploading ${formatUploadBytes(item.loaded, item.size)}` : "Uploading",
      };
    case "processing":
      return SERVER_STEP[item.serverStatus ?? "pending"];
    case "ready":
      return {
        index: STEP_COUNT,
        label: item.aiSkipped ? "Ready · AI paused" : item.note ? `Ready · ${item.note}` : "Ready",
      };
    case "failed":
      return { index: item.failedAt === "upload" ? 0 : 1, label: "Failed" };
  }
}

/** Percentage (0–100) uploaded for an item with a known size, else null. */
export function uploadPercent(item: Pick<UploadItem, "loaded" | "size">): number | null {
  if (item.size <= 0) return null;
  return Math.min(100, Math.max(0, Math.round((item.loaded / item.size) * 100)));
}

/** The progress bar's `aria-valuetext`: "Uploading, 38%" or "Summarising, step 3 of 4". */
export function stepValueText(item: UploadItem): string {
  if (item.phase === "uploading") {
    const pct = uploadPercent(item);
    if (pct !== null) return `Uploading, ${pct}%`;
  }
  const step = stepOf(item);
  if (item.phase === "ready" || item.phase === "failed") return step.label;
  return `${step.label}, step ${step.index + 1} of ${STEP_COUNT}`;
}

/** Map axios multipart progress (`loaded`/`total`) cleanly into `[0, size]`. */
export function scaleLoaded(loaded: number, total: number, size: number): number {
  if (size <= 0 || loaded <= 0) return 0;
  if (total > 0) return Math.min(size, Math.max(0, Math.round((loaded / total) * size)));
  return Math.min(size, Math.max(0, Math.round(loaded)));
}

/** Spread one `bulk_upload` batch's byte total across its files in proportion to their size. */
export function distributeBatchLoaded(sizes: number[], loaded: number, total: number): number[] {
  const batchSize = sizes.reduce((sum, s) => sum + Math.max(0, s), 0);
  const denom = total > 0 ? total : batchSize;
  const fraction = denom > 0 ? Math.min(1, Math.max(0, loaded / denom)) : 0;
  return sizes.map((s) => (s > 0 ? Math.min(s, Math.round(fraction * s)) : 0));
}

/* ---------------- Pre-flight checks (§2.6) ---------------- */

export interface PreflightOptions {
  usage: UsageSummary | null;
  isDemo: boolean;
  pendingDocs?: number;
  pendingBytes?: number;
}

export interface PreflightResult<T extends { file: File }> {
  admitted: T[];
  refused: SkippedUpload[];
}

function formatLimitMb(bytes: number): string {
  const mb = bytes / MB;
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

/**
 * Validate files against `useUsage()` before sending. Refused files are never sent and are
 * reported in one `describeSkippedUploads` toast. The server still enforces every limit.
 */
export function checkFilesBeforeUpload<T extends { file: File }>(
  entries: T[],
  { usage, isDemo, pendingDocs = 0, pendingBytes = 0 }: PreflightOptions,
): PreflightResult<T> {
  if (!entries.length) return { admitted: [], refused: [] };

  if (isDemo) {
    return {
      admitted: [],
      refused: entries.map(({ file }) => ({
        name: file.name,
        reason: "Uploads are disabled in the demo account.",
        code: "demo_disabled",
      })),
    };
  }

  if (usage && !usage.uploads.enabled) {
    const reason = usage.uploads.message || "Uploads are currently paused.";
    return {
      admitted: [],
      refused: entries.map(({ file }) => ({
        name: file.name,
        reason,
        code: "uploads_unavailable",
      })),
    };
  }

  const maxUploadMb = usage?.limits.max_upload_mb ?? null;
  const maxUploadBytes = maxUploadMb !== null ? maxUploadMb * MB : null;
  const enforceQuotas = Boolean(usage && !usage.exempt);
  let docsRemaining =
    enforceQuotas && usage && usage.quotas.documents.remaining !== null
      ? Math.max(0, usage.quotas.documents.remaining - pendingDocs)
      : null;
  let storageRemaining =
    enforceQuotas && usage && usage.quotas.storage.remaining !== null
      ? Math.max(0, usage.quotas.storage.remaining - pendingBytes)
      : null;

  const admitted: T[] = [];
  const refused: SkippedUpload[] = [];

  for (const entry of entries) {
    const { file } = entry;
    if (!isPdfFile(file)) {
      refused.push({ name: file.name, reason: "Not a PDF.", code: "not_a_pdf" });
      continue;
    }
    if (maxUploadBytes !== null && file.size > maxUploadBytes) {
      refused.push({
        name: file.name,
        reason: `Too large (${(file.size / MB).toFixed(1)} MB). The limit is ${maxUploadMb} MB per PDF.`,
        code: "file_too_large",
      });
      continue;
    }
    if (docsRemaining !== null && docsRemaining <= 0) {
      const limit = usage?.quotas.documents.limit;
      refused.push({
        name: file.name,
        reason: limit
          ? `You've reached the limit of ${limit} documents. Delete one to upload another.`
          : "You've reached your document limit. Delete one to upload another.",
        code: "quota_exceeded",
      });
      continue;
    }
    if (storageRemaining !== null && file.size > storageRemaining) {
      const limit = usage?.quotas.storage.limit;
      refused.push({
        name: file.name,
        reason: limit
          ? `This upload would go past your ${formatLimitMb(limit)} of storage. Delete a document to make room.`
          : "This upload would go past your storage limit. Delete a document to make room.",
        code: "quota_exceeded",
      });
      continue;
    }
    admitted.push(entry);
    if (docsRemaining !== null) docsRemaining -= 1;
    if (storageRemaining !== null) storageRemaining -= file.size;
  }

  return { admitted, refused };
}

/* ---------------- Placeholder rows (§2.7) ---------------- */

/**
 * Active uploads that should appear as placeholder rows at the top of `DocumentList` for the
 * current route/folder. Disappears automatically once the real document reaches a terminal
 * state in the library index (`existingDocIds`).
 */
export function placeholderItemsForView(
  items: UploadItem[],
  opts: {
    route: LibraryRoute;
    existingDocIds: ReadonlySet<number>;
    query?: string;
    includeSubfolders?: boolean;
    descendantFolderIds?: ReadonlySet<number> | null;
    inFolderScope?: boolean;
  },
): UploadItem[] {
  const {
    route,
    existingDocIds,
    query = "",
    includeSubfolders = false,
    descendantFolderIds = null,
    inFolderScope = false,
  } = opts;
  const q = foldForSearch(query).trim();
  const isSearching = q.length > 0;

  if (
    !isSearching &&
    (route.kind === "shared" ||
      route.kind === "reading" ||
      route.kind === "attention" ||
      route.kind === "clips")
  ) {
    return [];
  }

  return items.filter((item) => {
    if (!isActive(item)) return false;
    if (item.docId !== null && existingDocIds.has(item.docId)) return false;

    if (isSearching) {
      if (inFolderScope && route.kind === "folder") {
        if (descendantFolderIds) {
          if (item.folderId === null || !descendantFolderIds.has(item.folderId)) return false;
        } else if (item.folderId !== route.folderId) {
          return false;
        }
      }
      const haystack = `${foldForSearch(item.title)} ${foldForSearch(item.fileName)}`;
      if (!q.split(/\s+/).every((tok) => haystack.includes(tok))) return false;
      return true;
    }

    if (route.kind === "recent") return true;

    if (route.kind === "library") {
      return includeSubfolders ? true : item.folderId === null;
    }

    if (route.kind === "folder") {
      if (includeSubfolders && descendantFolderIds) {
        return item.folderId !== null && descendantFolderIds.has(item.folderId);
      }
      return item.folderId === route.folderId;
    }

    return false;
  });
}

/* ---------------- Summary ---------------- */

export interface QueueCounts {
  sending: number; // queued + uploading
  processing: number;
  active: number;
  ready: number;
  failed: number;
}

export function countItems(items: UploadItem[]): QueueCounts {
  const c = { sending: 0, processing: 0, active: 0, ready: 0, failed: 0 };
  for (const i of items) {
    if (i.phase === "queued" || i.phase === "uploading") c.sending++;
    else if (i.phase === "processing") c.processing++;
    else if (i.phase === "ready") c.ready++;
    else c.failed++;
  }
  c.active = c.sending + c.processing;
  return c;
}

/** The tray's header: "Uploading 2 · 3 ready · 1 failed". It changes only when a count does. */
export function summaryText(items: UploadItem[]): string {
  const c = countItems(items);
  const parts: string[] = [];
  if (c.sending > 0) parts.push(`Uploading ${c.active}`);
  else if (c.processing > 0) parts.push(`Processing ${c.processing}`);
  if (c.ready > 0) parts.push(`${c.ready} ready`);
  if (c.failed > 0) parts.push(`${c.failed} failed`);
  return parts.join(" · ") || "No uploads";
}

/* ---------------- Saving ---------------- */

/** The list before it was kept per user (useUploadProgress). Removed on load. */
export const LEGACY_STORAGE_KEY = "upload_progress_state";
export const storageKey = (userId: number) => `pp.uploads.${userId}`;
export const READY_TTL_MS = 24 * 60 * 60 * 1000;
export const INTERRUPTED_MESSAGE = "Upload interrupted. Add the file again.";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * What is worth keeping across a reload: every item the server knows (`docId`), plus the ones
 * still being sent, so a reload mid-upload is reported. A failed send without a document is
 * only a notice: its File is gone after a reload.
 */
export function itemsToSave(items: UploadItem[]): UploadItem[] {
  return items.filter((i) => i.docId !== null || i.phase === "queued" || i.phase === "uploading");
}

function isItem(x: unknown): x is UploadItem {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return (
    typeof o.key === "string" &&
    typeof o.fileName === "string" &&
    typeof o.phase === "string" &&
    ["queued", "uploading", "processing", "ready", "failed"].includes(o.phase as string)
  );
}

/** Items read back from storage: interrupted sends become failed, ready ones older than a day go. */
export function restoreItems(raw: string | null, now: number): UploadItem[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const nowIso = new Date(now).toISOString();
  const out: UploadItem[] = [];
  for (const x of parsed) {
    if (!isItem(x)) continue;
    const item = newItem(x, x.startedAt || nowIso);
    if (item.phase === "queued" || item.phase === "uploading") {
      out.push({
        ...item,
        phase: "failed",
        failedAt: "upload",
        loaded: 0,
        error: INTERRUPTED_MESSAGE,
        finishedAt: nowIso,
      });
      continue;
    }
    if (item.phase === "ready") {
      const at = Date.parse(item.finishedAt ?? item.startedAt);
      if (!Number.isFinite(at) || now - at > READY_TTL_MS) continue;
    }
    if (item.phase === "processing" && !isServerStatus(item.serverStatus)) item.serverStatus = "pending";
    out.push(item);
  }
  return out;
}

export function loadSaved(storage: StorageLike, userId: number, now: number): UploadItem[] {
  try {
    storage.removeItem(LEGACY_STORAGE_KEY);
    return restoreItems(storage.getItem(storageKey(userId)), now);
  } catch {
    return [];
  }
}

export function saveItems(storage: StorageLike, userId: number, items: UploadItem[]): void {
  try {
    const keep = itemsToSave(items);
    if (keep.length) storage.setItem(storageKey(userId), JSON.stringify(keep));
    else storage.removeItem(storageKey(userId));
  } catch {
    /* storage full or unavailable: the queue still works for this page */
  }
}

/* ---------------- Misc ---------------- */

function trimZero(n: string): string {
  return n.endsWith(".0") ? n.slice(0, -2) : n;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

/** Compact byte progress sharing one unit: "4.2 of 11 MB", "120 of 512 KB", "10 of 20 B". */
export function formatUploadBytes(loaded: number, size: number): string {
  const clamped = Math.min(Math.max(0, loaded), Math.max(0, size));
  if (size >= MB) {
    return `${trimZero((clamped / MB).toFixed(1))} of ${trimZero((size / MB).toFixed(1))} MB`;
  }
  if (size >= 1024) {
    return `${trimZero((clamped / 1024).toFixed(1))} of ${trimZero((size / 1024).toFixed(1))} KB`;
  }
  return `${Math.round(clamped)} of ${Math.round(size)} B`;
}

/** "paper.final.pdf" → "paper.final" (the title a new document gets). */
export function titleFromFileName(name: string): string {
  return name.replace(/\.[^.]+$/, "") || name;
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * Split a folder upload into `bulk_upload` requests of at most `maxFiles` files and `maxBytes`
 * bytes each, keeping the order. A file bigger than `maxBytes` goes alone (the server allows one
 * PDF up to `MAX_UPLOAD_MB` in a request of its own).
 */
export function batchUploads<T>(
  list: T[],
  maxFiles: number,
  maxBytes: number,
  sizeOf: (item: T) => number,
): T[][] {
  const files = Math.max(1, Math.floor(maxFiles) || 1);
  const bytes = maxBytes > 0 ? maxBytes : Infinity;
  const out: T[][] = [];
  let batch: T[] = [];
  let batchBytes = 0;
  for (const item of list) {
    const size = Math.max(0, sizeOf(item) || 0);
    if (batch.length > 0 && (batch.length >= files || batchBytes + size > bytes)) {
      out.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(item);
    batchBytes += size;
  }
  if (batch.length > 0) out.push(batch);
  return out;
}
