import type { IndexDocument, IndexFolder, IndexWebClip, LibraryIndex } from "../../lib/api";

export type OptimisticDocPatch = Partial<IndexDocument>;

export interface OptimisticPatchHandle {
  /** Mark the in-flight write as settled, optionally refining values with server-confirmed fields. */
  settle: (confirmed?: OptimisticDocPatch) => void;
  /** Revert this write's overlay (no-op for any field already superseded by a newer write). */
  rollback: () => void;
}

interface CachedIndexEntry {
  userId: number;
  /** Latest server snapshot plus explicit non-optimistic local patches. */
  baseData: LibraryIndex;
  /** `baseData` with active `userId` overlays applied. */
  data: LibraryIndex;
  fetchedAt: number;
}

interface FieldOverlay {
  seq: number;
  value: unknown;
  inFlight: boolean;
  settledAt: number | null;
}

type DocFieldMap = Map<keyof IndexDocument, FieldOverlay>;
type UserOverlayMap = Map<number, DocFieldMap>;

const MAX_SCROLL_ENTRIES = 20;

let cachedEntry: CachedIndexEntry | null = null;
let overlaySeq = 0;

/** userId -> docId -> field -> FieldOverlay */
const overlaysByUser = new Map<number, UserOverlayMap>();
/** `${userId}:${pathKey}` -> scrollTop (insertion order maintained as LRU) */
const scrollPositions = new Map<string, number>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function definedEntries<T extends object>(patch: Partial<T>): Array<[keyof T, T[keyof T]]> {
  const out: Array<[keyof T, T[keyof T]]> = [];
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) {
      out.push([k as keyof T, v as T[keyof T]]);
    }
  }
  return out;
}

function patchDocInIndex(
  index: LibraryIndex,
  docId: number,
  entries: ReadonlyArray<[keyof IndexDocument, IndexDocument[keyof IndexDocument]]>,
): LibraryIndex {
  if (entries.length === 0) return index;
  let changed = false;
  const documents = index.documents.map((doc) => {
    if (doc.id !== docId) return doc;
    let docChanged = false;
    for (const [field, value] of entries) {
      if (!Object.is(doc[field], value)) {
        docChanged = true;
        break;
      }
    }
    if (!docChanged) return doc;
    changed = true;
    const next: IndexDocument = { ...doc };
    for (const [field, value] of entries) {
      (next as Record<keyof IndexDocument, unknown>)[field] = value;
    }
    return next;
  });
  return changed ? { ...index, documents } : index;
}

function patchFolderInIndex(
  index: LibraryIndex,
  folderId: number,
  entries: ReadonlyArray<[keyof IndexFolder, IndexFolder[keyof IndexFolder]]>,
): LibraryIndex {
  if (entries.length === 0) return index;
  let changed = false;
  const folders = index.folders.map((folder) => {
    if (folder.id !== folderId) return folder;
    let folderChanged = false;
    for (const [field, value] of entries) {
      if (!Object.is(folder[field], value)) {
        folderChanged = true;
        break;
      }
    }
    if (!folderChanged) return folder;
    changed = true;
    const next: IndexFolder = { ...folder };
    for (const [field, value] of entries) {
      (next as Record<keyof IndexFolder, unknown>)[field] = value;
    }
    return next;
  });
  return changed ? { ...index, folders } : index;
}

function patchClipInIndex(
  index: LibraryIndex,
  clipId: number,
  entries: ReadonlyArray<[keyof IndexWebClip, IndexWebClip[keyof IndexWebClip]]>,
): LibraryIndex {
  const clips = index.web_clips ?? [];
  if (entries.length === 0 || clips.length === 0) return index;
  let changed = false;
  const web_clips = clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    let clipChanged = false;
    for (const [field, value] of entries) {
      if (!Object.is(clip[field], value)) {
        clipChanged = true;
        break;
      }
    }
    if (!clipChanged) return clip;
    changed = true;
    const next: IndexWebClip = { ...clip };
    for (const [field, value] of entries) {
      (next as Record<keyof IndexWebClip, unknown>)[field] = value;
    }
    return next;
  });
  return changed ? { ...index, web_clips } : index;
}

function removeFromIndex(
  index: LibraryIndex,
  docSet: ReadonlySet<number> | null,
  folderSet: ReadonlySet<number> | null,
  clipSet: ReadonlySet<number> | null,
): LibraryIndex {
  const nextDocs = docSet ? index.documents.filter((d) => !docSet.has(d.id)) : index.documents;
  const nextFolders = folderSet
    ? index.folders.filter((f) => !folderSet.has(f.id))
    : index.folders;
  const curClips = index.web_clips ?? [];
  const nextClips = clipSet ? curClips.filter((c) => !clipSet.has(c.id)) : curClips;
  if (
    nextDocs.length === index.documents.length &&
    nextFolders.length === index.folders.length &&
    nextClips.length === curClips.length
  ) {
    return index;
  }
  return { ...index, documents: nextDocs, folders: nextFolders, web_clips: nextClips };
}

function pruneSettledOverlays(userId: number, fetchStartedAt: number): void {
  const userMap = overlaysByUser.get(userId);
  if (!userMap) return;
  for (const [docId, fieldMap] of userMap) {
    for (const [field, entry] of fieldMap) {
      if (!entry.inFlight && entry.settledAt !== null && entry.settledAt < fetchStartedAt) {
        fieldMap.delete(field);
      }
    }
    if (fieldMap.size === 0) {
      userMap.delete(docId);
    }
  }
  if (userMap.size === 0) {
    overlaysByUser.delete(userId);
  }
}

function applyOverlays(userId: number, baseData: LibraryIndex, minSettledAt?: number): LibraryIndex {
  const userMap = overlaysByUser.get(userId);
  if (!userMap || userMap.size === 0) return baseData;

  let changed = false;
  const documents = baseData.documents.map((doc) => {
    const fieldMap = userMap.get(doc.id);
    if (!fieldMap || fieldMap.size === 0) return doc;

    let next: IndexDocument | null = null;
    for (const [field, entry] of fieldMap) {
      if (
        minSettledAt !== undefined &&
        !entry.inFlight &&
        (entry.settledAt === null || entry.settledAt < minSettledAt)
      ) {
        continue;
      }
      if (!Object.is(doc[field], entry.value)) {
        if (!next) next = { ...doc };
        (next as Record<keyof IndexDocument, unknown>)[field] = entry.value;
      }
    }
    if (next) {
      changed = true;
      return next;
    }
    return doc;
  });

  return changed ? { ...baseData, documents } : baseData;
}

function getOrCreateDocFieldMap(userId: number, docId: number): DocFieldMap {
  let userMap = overlaysByUser.get(userId);
  if (!userMap) {
    userMap = new Map();
    overlaysByUser.set(userId, userMap);
  }
  let fieldMap = userMap.get(docId);
  if (!fieldMap) {
    fieldMap = new Map();
    userMap.set(docId, fieldMap);
  }
  return fieldMap;
}

function cleanupEmptyOverlayMaps(userId: number, docId: number): void {
  const userMap = overlaysByUser.get(userId);
  if (!userMap) return;
  const fieldMap = userMap.get(docId);
  if (fieldMap && fieldMap.size === 0) {
    userMap.delete(docId);
  }
  if (userMap.size === 0) {
    overlaysByUser.delete(userId);
  }
}

function docsEqual(a: LibraryIndex, b: LibraryIndex): boolean {
  if (a === b) return true;
  if (a.documents.length !== b.documents.length) return false;
  for (let i = 0; i < a.documents.length; i++) {
    const da = a.documents[i];
    const db = b.documents[i];
    if (da === db) continue;
    if (da.id !== db.id) return false;
    const keys = Object.keys(da) as Array<keyof IndexDocument>;
    for (const key of keys) {
      if (!Object.is(da[key], db[key])) return false;
    }
  }
  return true;
}

function reprojectCachedEntry(userId: number): void {
  if (!cachedEntry || cachedEntry.userId !== userId) return;
  const prevData = cachedEntry.data;
  const nextData = applyOverlays(userId, cachedEntry.baseData);
  if (!docsEqual(prevData, nextData)) {
    cachedEntry = { ...cachedEntry, data: nextData };
    notifyListeners();
  }
}

/** Synchronous read for `useLibraryIndex` initial state. Returns `null` on miss or `userId` mismatch. */
export function readCachedLibraryIndex(userId: number | null | undefined): LibraryIndex | null {
  if (userId == null || !cachedEntry || cachedEntry.userId !== userId) return null;
  return cachedEntry.data;
}

/** Timestamp (`Date.now()`) of the last committed server fetch for `userId`, or `0` on miss. */
export function readCachedLibraryFetchedAt(userId: number | null | undefined): number {
  if (userId == null || !cachedEntry || cachedEntry.userId !== userId) return 0;
  return cachedEntry.fetchedAt;
}

/**
 * Commit a `/library/index/` response for `userId`.
 * Any optimistic field overlay still in-flight or settled at/after `fetchStartedAt` wins over
 * `serverData`; overlays settled strictly before `fetchStartedAt` are pruned automatically.
 * Overlays never resurrect documents absent from `serverData`.
 */
export function commitLibraryIndex(
  userId: number,
  serverData: LibraryIndex,
  fetchStartedAt: number,
): LibraryIndex {
  pruneSettledOverlays(userId, fetchStartedAt);
  const merged = applyOverlays(userId, serverData, fetchStartedAt);
  cachedEntry = {
    userId,
    baseData: serverData,
    data: merged,
    fetchedAt: Date.now(),
  };
  notifyListeners();
  return merged;
}

/** Immutably patch one document in the cached index (when `userId` matches and the doc exists). */
export function patchCachedLibraryDocument(
  userId: number,
  docId: number,
  patch: Partial<IndexDocument>,
): void {
  if (!cachedEntry || cachedEntry.userId !== userId) return;
  const entries = definedEntries(patch);
  if (entries.length === 0) return;

  const nextBase = patchDocInIndex(cachedEntry.baseData, docId, entries);
  const nextData = patchDocInIndex(cachedEntry.data, docId, entries);
  if (nextBase === cachedEntry.baseData && nextData === cachedEntry.data) return;

  cachedEntry = { ...cachedEntry, baseData: nextBase, data: nextData };
  notifyListeners();
}

/** Immutably patch one folder in the cached index (when `userId` matches and the folder exists). */
export function patchCachedLibraryFolder(
  userId: number,
  folderId: number,
  patch: Partial<IndexFolder>,
): void {
  if (!cachedEntry || cachedEntry.userId !== userId) return;
  const entries = definedEntries(patch);
  if (entries.length === 0) return;

  const nextBase = patchFolderInIndex(cachedEntry.baseData, folderId, entries);
  const nextData = patchFolderInIndex(cachedEntry.data, folderId, entries);
  if (nextBase === cachedEntry.baseData && nextData === cachedEntry.data) return;

  cachedEntry = { ...cachedEntry, baseData: nextBase, data: nextData };
  notifyListeners();
}

/** Immutably patch one article (`IndexWebClip`) in the cached index (instant return from `/article/:id`). */
export function patchCachedLibraryClip(
  userId: number,
  clipId: number,
  patch: Partial<IndexWebClip>,
): void {
  if (!cachedEntry || cachedEntry.userId !== userId) return;
  const entries = definedEntries(patch);
  if (entries.length === 0) return;

  const nextBase = patchClipInIndex(cachedEntry.baseData, clipId, entries);
  const nextData = patchClipInIndex(cachedEntry.data, clipId, entries);
  if (nextBase === cachedEntry.baseData && nextData === cachedEntry.data) return;

  cachedEntry = { ...cachedEntry, baseData: nextBase, data: nextData };
  notifyListeners();
}

/** Remove deleted documents, folders, and/or articles from the cached index. */
export function removeCachedLibraryItems(
  userId: number,
  ids: { docIds?: readonly number[]; folderIds?: readonly number[]; clipIds?: readonly number[] },
): void {
  if (!cachedEntry || cachedEntry.userId !== userId) return;
  const docSet = ids.docIds?.length ? new Set(ids.docIds) : null;
  const folderSet = ids.folderIds?.length ? new Set(ids.folderIds) : null;
  const clipSet = ids.clipIds?.length ? new Set(ids.clipIds) : null;
  if (!docSet && !folderSet && !clipSet) return;

  const nextBase = removeFromIndex(cachedEntry.baseData, docSet, folderSet, clipSet);
  const nextData = removeFromIndex(cachedEntry.data, docSet, folderSet, clipSet);
  if (nextBase === cachedEntry.baseData && nextData === cachedEntry.data) return;

  cachedEntry = { ...cachedEntry, baseData: nextBase, data: nextData };
  notifyListeners();
}

/**
 * Register per-field in-flight optimistic overlays for `(userId, docId)` and immediately apply
 * them to the cached index. Each field receives a monotonic sequence number so concurrent writes
 * on different fields settle independently and a slower write never overwrites or rolls back a
 * newer write on the same field.
 */
export function beginOptimisticDocPatch(
  userId: number,
  docId: number,
  patch: OptimisticDocPatch,
): OptimisticPatchHandle {
  const entries = definedEntries(patch);
  const seq = ++overlaySeq;
  const ownedFields = entries.map(([field]) => field);

  if (entries.length > 0) {
    const fieldMap = getOrCreateDocFieldMap(userId, docId);
    for (const [field, value] of entries) {
      fieldMap.set(field, { seq, value, inFlight: true, settledAt: null });
    }
    reprojectCachedEntry(userId);
  }

  let finalized = false;

  return {
    settle(confirmed?: OptimisticDocPatch) {
      if (finalized) return;
      finalized = true;
      const now = Date.now();
      const confirmedEntries = confirmed ? definedEntries(confirmed) : [];
      const confirmedByField = new Map<keyof IndexDocument, unknown>(confirmedEntries);

      const userMap = overlaysByUser.get(userId);
      const fieldMap = userMap?.get(docId);
      let valueChanged = false;

      if (fieldMap) {
        for (const field of ownedFields) {
          const current = fieldMap.get(field);
          if (!current || current.seq !== seq) continue;
          current.inFlight = false;
          current.settledAt = now;
          if (confirmedByField.has(field)) {
            const nextVal = confirmedByField.get(field);
            if (!Object.is(current.value, nextVal)) {
              current.value = nextVal;
              valueChanged = true;
            }
          }
        }
      }

      // Support any extra server-confirmed fields not present in the initial optimistic patch,
      // as long as no newer overlay already owns that field.
      for (const [field, value] of confirmedEntries) {
        if (ownedFields.includes(field)) continue;
        const targetMap = getOrCreateDocFieldMap(userId, docId);
        const existing = targetMap.get(field);
        if (!existing || existing.seq < seq) {
          targetMap.set(field, { seq, value, inFlight: false, settledAt: now });
          valueChanged = true;
        }
      }

      if (valueChanged) {
        reprojectCachedEntry(userId);
      }
    },

    rollback() {
      if (finalized) return;
      finalized = true;
      const userMap = overlaysByUser.get(userId);
      const fieldMap = userMap?.get(docId);
      if (!fieldMap) return;

      let removedAny = false;
      for (const field of ownedFields) {
        const current = fieldMap.get(field);
        if (current && current.seq === seq) {
          fieldMap.delete(field);
          removedAny = true;
        }
      }

      if (removedAny) {
        cleanupEmptyOverlayMaps(userId, docId);
        reprojectCachedEntry(userId);
      }
    },
  };
}

/** Subscribe to cached index updates (commits, local patches, optimistic overlays). */
export function subscribeLibraryCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Record scroll position for `${userId}:${pathKey}` (LRU-bounded to 20 entries). */
export function saveLibraryScroll(userId: number, pathKey: string, scrollTop: number): void {
  if (!Number.isFinite(scrollTop)) return;
  const key = `${userId}:${pathKey}`;
  const value = Math.max(0, scrollTop);
  scrollPositions.delete(key);
  scrollPositions.set(key, value);
  if (scrollPositions.size > MAX_SCROLL_ENTRIES) {
    const oldest = scrollPositions.keys().next().value;
    if (oldest !== undefined) scrollPositions.delete(oldest);
  }
}

/** Read saved scroll position for `${userId}:${pathKey}`, or `null` if none is stored. */
export function readLibraryScroll(
  userId: number | null | undefined,
  pathKey: string,
): number | null {
  if (userId == null) return null;
  const key = `${userId}:${pathKey}`;
  const value = scrollPositions.get(key);
  if (value === undefined) return null;
  // Refresh LRU recency.
  scrollPositions.delete(key);
  scrollPositions.set(key, value);
  return value;
}

/** Reset cached index, all optimistic overlays, and all saved scroll positions. */
export function clearLibraryCache(): void {
  cachedEntry = null;
  overlaysByUser.clear();
  scrollPositions.clear();
}
