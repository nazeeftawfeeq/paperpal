import { useCallback, useEffect, useState } from "react";

import {
  getDocument,
  getWebClip,
  listDocumentShares,
  listFolderShares,
  type Document,
  type IndexDocument,
  type IndexFolder,
  type IndexWebClip,
  type ShareRecord,
  type WebClip,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";

interface CachedDocEntry {
  generatedAt: string;
  sharesVersion: number;
  fetchedAt: number;
  doc: Document;
  shares: ShareRecord[];
}

interface CachedFolderSharesEntry {
  generatedAt: string;
  sharesVersion: number;
  shares: ShareRecord[];
}

interface CachedWebClipEntry {
  generatedAt: string;
  fetchedAt: number;
  clip: WebClip;
}

/** R2 presigned file URLs live for 60 min; reuse cached `Document`s safely within 45 min. */
export const DOC_FILE_URL_TTL_MS = 45 * 60 * 1000;

/** Per-session detail cache for InspectorPanel and ViewerPage, keyed by document ID. */
const docDetailCache = new Map<number, CachedDocEntry>();
/** Per-session folder share cache for Folder Inspector, keyed by folder ID. */
const folderSharesCache = new Map<number, CachedFolderSharesEntry>();
/** Per-session article detail cache for InspectorPanel and ArticleReaderPage. */
const webClipDetailCache = new Map<number, CachedWebClipEntry>();

export function readCachedWebClip(clipId: number): WebClip | null {
  return webClipDetailCache.get(clipId)?.clip ?? null;
}

export function cacheWebClipDetail(clip: WebClip, generatedAt = ""): void {
  const existing = webClipDetailCache.get(clip.id);
  webClipDetailCache.set(clip.id, {
    generatedAt: generatedAt || existing?.generatedAt || "",
    fetchedAt: Date.now(),
    clip,
  });
}

export function invalidateCachedWebClip(clipId: number): void {
  webClipDetailCache.delete(clipId);
}

/**
 * Returns a fresh cached `Document` for instant ViewerPage open (skipping `GET /documents/:id/`
 * and preserving the R2 presigned URL for native browser HTTP cache hits on repeat opens).
 * Skips non-completed docs so a paper that just finished processing always fetches fresh.
 */
export function readCachedDocument(
  docId: number,
  indexDoc?: IndexDocument | null,
  maxAgeMs: number = DOC_FILE_URL_TTL_MS,
): Document | null {
  const hit = docDetailCache.get(docId);
  if (!hit) return null;
  if (!hit.doc.file || hit.doc.processing_status !== "completed" || hit.doc.ai_skipped) {
    return null;
  }
  if (Date.now() - hit.fetchedAt >= maxAgeMs) return null;
  // Cross-check against the latest library index so renames, moves, shares, retries, or
  // background refreshes automatically invalidate a stale detail entry.
  if (
    indexDoc &&
    (hit.doc.updated_at !== indexDoc.updated_at ||
      Boolean(hit.doc.is_shared) !== indexDoc.is_shared ||
      hit.doc.folder !== indexDoc.folder ||
      hit.doc.my_role !== indexDoc.my_role ||
      hit.doc.processing_status !== indexDoc.processing_status ||
      Boolean(hit.doc.ai_skipped) !== indexDoc.ai_skipped)
  ) {
    docDetailCache.delete(docId);
    return null;
  }
  return hit.doc;
}

/** Stores or refreshes a full `Document` in the session detail cache (called by ViewerPage too). */
export function cacheDocumentDetail(doc: Document): void {
  const existing = docDetailCache.get(doc.id);
  docDetailCache.set(doc.id, {
    generatedAt: existing?.generatedAt ?? "",
    sharesVersion: existing?.sharesVersion ?? 0,
    fetchedAt: Date.now(),
    doc,
    shares: existing?.shares ?? [],
  });
}

export function invalidateCachedDocument(docId: number): void {
  docDetailCache.delete(docId);
}

export function clearDocumentDetailCache(): void {
  docDetailCache.clear();
  folderSharesCache.clear();
  webClipDetailCache.clear();
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { name?: string; code?: string };
  return e.name === "AbortError" || e.name === "CanceledError" || e.code === "ERR_CANCELED";
}

export interface UseDocumentDetailOptions {
  enabled: boolean;
  generatedAt: string;
  sharesVersion: number;
}

export interface UseDocumentDetailResult {
  doc: Document | null;
  shares: ShareRecord[];
  loading: boolean;
  error: string | null;
  setCachedDoc: (updated: Document) => void;
  refresh: () => void;
}

/**
 * Lazy-loads full `Document` details (`summary`, `key_terms`, citation metadata,
 * `processing_note`) and conditional shares for `InspectorPanel`.
 *
 * - Calls `listDocumentShares(id)` ONLY when `summary.is_shared || summary.my_role !== "owner"`.
 * - Caches per session and automatically revalidates when `generatedAt` or `sharesVersion` changes.
 * - Exposes `setCachedDoc` so inline metadata edits reflect instantaneously.
 */
export function useDocumentDetail(
  docSummary: IndexDocument | null,
  { enabled, generatedAt, sharesVersion }: UseDocumentDetailOptions,
): UseDocumentDetailResult {
  const docId = docSummary?.id ?? null;
  const needsShares = Boolean(
    docSummary && (docSummary.is_shared || docSummary.my_role !== "owner"),
  );

  const [doc, setDoc] = useState<Document | null>(() => {
    if (!enabled || docId === null) return null;
    const hit = docDetailCache.get(docId);
    return hit ? hit.doc : null;
  });
  const [shares, setShares] = useState<ShareRecord[]>(() => {
    if (!enabled || docId === null) return [];
    const hit = docDetailCache.get(docId);
    return hit ? hit.shares : [];
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!enabled || docId === null) {
      setDoc(null);
      setShares([]);
      setLoading(false);
      setError(null);
      return;
    }

    const cached = docDetailCache.get(docId);
    if (
      cached &&
      cached.generatedAt === generatedAt &&
      cached.sharesVersion === sharesVersion
    ) {
      setDoc(cached.doc);
      setShares(cached.shares);
      setLoading(false);
      setError(null);
      return;
    }

    // Show stale cached doc while revalidating, or clear when switching to an uncached doc.
    if (cached) {
      setDoc(cached.doc);
      setShares(cached.shares);
    } else {
      setDoc(null);
      setShares([]);
    }

    const controller = new AbortController();
    let alive = true;
    setLoading(true);
    setError(null);

    Promise.all([
      getDocument(docId, controller.signal),
      needsShares
        ? listDocumentShares(docId, controller.signal).catch(() => [] as ShareRecord[])
        : Promise.resolve<ShareRecord[]>([]),
    ])
      .then(([fullDoc, shareList]) => {
        if (!alive) return;
        docDetailCache.set(docId, {
          generatedAt,
          sharesVersion,
          fetchedAt: Date.now(),
          doc: fullDoc,
          shares: shareList,
        });
        setDoc(fullDoc);
        setShares(shareList);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive || isAbortError(err)) return;
        setError(apiErrorMessage(err, "Couldn't load document details."));
        setLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [docId, enabled, generatedAt, needsShares, sharesVersion, reloadNonce]);

  const setCachedDoc = useCallback(
    (updated: Document) => {
      const existing = docDetailCache.get(updated.id);
      docDetailCache.set(updated.id, {
        generatedAt,
        sharesVersion,
        fetchedAt: existing?.fetchedAt ?? Date.now(),
        doc: updated,
        shares: existing?.shares ?? [],
      });
      if (updated.id === docId) {
        setDoc(updated);
      }
    },
    [docId, generatedAt, sharesVersion],
  );

  const refresh = useCallback(() => {
    if (docId !== null) docDetailCache.delete(docId);
    setReloadNonce((n) => n + 1);
  }, [docId]);

  return { doc, shares, loading, error, setCachedDoc, refresh };
}

/**
 * Conditional share loader for the Folder Inspector: calls `listFolderShares` only
 * when `folder.is_shared || folder.my_role !== "owner"`.
 */
export function useFolderShares(
  folder: IndexFolder | null,
  { enabled, generatedAt, sharesVersion }: UseDocumentDetailOptions,
): { shares: ShareRecord[]; loading: boolean } {
  const folderId = folder?.id ?? null;
  const needsShares = Boolean(folder && (folder.is_shared || folder.my_role !== "owner"));

  const [shares, setShares] = useState<ShareRecord[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled || folderId === null || !needsShares) {
      setShares([]);
      setLoading(false);
      return;
    }

    const cached = folderSharesCache.get(folderId);
    if (cached && cached.generatedAt === generatedAt && cached.sharesVersion === sharesVersion) {
      setShares(cached.shares);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let alive = true;
    setLoading(true);

    listFolderShares(folderId, controller.signal)
      .then((list) => {
        if (!alive) return;
        folderSharesCache.set(folderId, { generatedAt, sharesVersion, shares: list });
        setShares(list);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive || isAbortError(err)) return;
        setShares([]);
        setLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [enabled, folderId, generatedAt, needsShares, sharesVersion]);

  return { shares, loading };
}

export interface UseWebClipDetailResult {
  clip: WebClip | null;
  loading: boolean;
  error: string | null;
  setCachedClip: (updated: WebClip) => void;
  refresh: () => void;
}

/**
 * Lazy-loads full `WebClip` (article) details (`summary`, `extracted_text`, `content_markdown`)
 * when an article is previewed in `InspectorPanel`, caching per session so opening `/article/:id`
 * can hydrate immediately.
 */
export function useWebClipDetail(
  clipSummary: IndexWebClip | null,
  { enabled, generatedAt }: { enabled: boolean; generatedAt: string },
): UseWebClipDetailResult {
  const clipId = clipSummary?.id ?? null;

  const [clip, setClip] = useState<WebClip | null>(() => {
    if (!enabled || clipId === null) return null;
    return webClipDetailCache.get(clipId)?.clip ?? null;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    if (!enabled || clipId === null) {
      setClip(null);
      setLoading(false);
      setError(null);
      return;
    }

    const cached = webClipDetailCache.get(clipId);
    if (cached && cached.generatedAt === generatedAt && generatedAt !== "") {
      setClip(cached.clip);
      setLoading(false);
      setError(null);
      return;
    }

    setClip(cached ? cached.clip : null);
    const controller = new AbortController();
    let alive = true;
    setLoading(true);
    setError(null);

    getWebClip(clipId, controller.signal)
      .then((full) => {
        if (!alive) return;
        webClipDetailCache.set(clipId, {
          generatedAt,
          fetchedAt: Date.now(),
          clip: full,
        });
        setClip(full);
        setLoading(false);
      })
      .catch((err) => {
        if (!alive || isAbortError(err)) return;
        setError(apiErrorMessage(err, "Couldn't load article details."));
        setLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [clipId, enabled, generatedAt, reloadNonce]);

  const setCachedClip = useCallback(
    (updated: WebClip) => {
      webClipDetailCache.set(updated.id, {
        generatedAt,
        fetchedAt: Date.now(),
        clip: updated,
      });
      if (updated.id === clipId) {
        setClip(updated);
      }
    },
    [clipId, generatedAt],
  );

  const refresh = useCallback(() => {
    if (clipId !== null) webClipDetailCache.delete(clipId);
    setReloadNonce((n) => n + 1);
  }, [clipId]);

  return { clip, loading, error, setCachedClip, refresh };
}
