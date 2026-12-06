import { useCallback, useState } from "react";
import { toast } from "sonner";

import { useUploadQueue } from "../../contexts/useUploadQueue";
import { useUsage } from "../../contexts/UsageContext";
import {
  cancelDocumentProcessing,
  createFolder,
  deleteDocument,
  deleteFolder,
  deleteWebClip,
  moveDocument,
  moveFolder,
  removeMyShareAccess,
  renameDocument,
  renameFolder,
  retryDocumentProcessing,
  updateDocumentMetadata,
  updateWebClip,
  type Document,
  type DocumentMetadataPatch,
  type Folder,
  type IndexDocument,
  type IndexFolder,
  type IndexWebClip,
  type LibraryIndex,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import { buildFolderTrees, clipDisplayTitle } from "./libraryIndex";
import { movedLabel, startMoveProgressToast } from "./moveProgress";
import { isPdfFile } from "./libraryUtils";
import type { ConfirmPrompt } from "./types";

type MoveUnshareError = {
  response?: {
    status?: number;
    data?: {
      requires_confirmation?: boolean;
      share_count?: number;
      shared_users?: Array<{ username: string }>;
    };
  };
};

export interface LibraryActionsDeps {
  index: LibraryIndex | null;
  refresh: () => Promise<LibraryIndex | null>;
  patchDocument: (id: number, patch: Partial<IndexDocument>) => void;
  patchFolder: (id: number, patch: Partial<IndexFolder>) => void;
  patchClip?: (id: number, patch: Partial<IndexWebClip>) => void;
  removeItemsLocally?: (ids: DeleteTargetItems) => void;
  onClearSelection?: () => void;
}

export interface MoveTargetItems {
  docIds?: readonly number[];
  folderIds?: readonly number[];
  clipIds?: readonly number[];
}

export interface DeleteTargetItems {
  docIds?: readonly number[];
  folderIds?: readonly number[];
  clipIds?: readonly number[];
}

export interface UseLibraryActionsResult {
  confirmPrompt: ConfirmPrompt | null;
  dismissConfirm: () => void;
  uploadFiles: (
    rawFiles: File[],
    targetFolderId: number | null,
    opts?: { onAccepted?: () => void },
  ) => Promise<boolean>;
  uploadFolderFiles: (
    rawFiles: File[],
    targetFolderId: number | null,
    opts?: { onAccepted?: () => void },
  ) => Promise<boolean>;
  createNewFolder: (name: string, parentId: number | null) => Promise<Folder>;
  renameFolderItem: (id: number, nextName: string) => Promise<void>;
  renameDocumentItem: (id: number, nextTitle: string) => Promise<void>;
  renameClipItem: (id: number, nextTitle: string) => Promise<void>;
  updateMetadata: (id: number, patch: DocumentMetadataPatch) => Promise<Document>;
  moveItems: (items: MoveTargetItems, destFolderId: number | null) => Promise<boolean>;
  deleteItems: (
    items: DeleteTargetItems,
    opts?: { currentFolderId?: number | null; onCurrentFolderDeleted?: () => void },
  ) => void;
  removeShared: (
    kind: "folder" | "document" | "web_clip",
    id: number,
    label: string,
    onDone?: () => void,
  ) => void;
  retryProcessing: (docId: number) => Promise<void>;
  retryAllAttention: (docIds: readonly number[]) => Promise<void>;
  cancelProcessing: (docId: number) => Promise<void>;
  trackRetriedDocument: (
    doc: Pick<IndexDocument | Document, "id" | "title" | "extracted_title" | "size_bytes" | "folder">,
  ) => void;
}

function isMoveUnshareRequired(err: unknown): MoveUnshareError | null {
  const e = err as MoveUnshareError;
  if (e?.response?.status === 403 && e.response?.data?.requires_confirmation) {
    return e;
  }
  return null;
}

/**
 * All library write operations (uploads, CRUD, metadata edits, concurrent bulk moves/deletes,
 * share removal, processing retry/cancel) with zero side effects inside `setState` updaters.
 */
export function useLibraryActions({
  index,
  refresh,
  patchDocument,
  patchFolder,
  patchClip,
  removeItemsLocally,
  onClearSelection,
}: LibraryActionsDeps): UseLibraryActionsResult {
  const uploadQueue = useUploadQueue();
  const { enqueue, enqueueFolder, track, forget } = uploadQueue;
  const { refreshUsage } = useUsage();

  const [confirmPrompt, setConfirmPrompt] = useState<ConfirmPrompt | null>(null);
  const dismissConfirm = useCallback(() => setConfirmPrompt(null), []);

  const uploadFiles = useCallback(
    async (
      rawFiles: File[],
      targetFolderId: number | null,
      opts?: { onAccepted?: () => void },
    ) => {
      if (!rawFiles.length) return false;
      const { created } = await enqueue(rawFiles, targetFolderId, {
        onAccepted: opts?.onAccepted,
      });
      if (created > 0) void refresh();
      return created > 0;
    },
    [enqueue, refresh],
  );

  const uploadFolderFiles = useCallback(
    async (
      rawFiles: File[],
      targetFolderId: number | null,
      opts?: { onAccepted?: () => void },
    ) => {
      const pdfs = rawFiles.filter(isPdfFile);
      if (!pdfs.length) {
        if (rawFiles.length > 0) toast.error("No PDF files found in that folder.");
        return false;
      }
      const paths = pdfs.map(
        (f: File & { webkitRelativePath?: string }) => f.webkitRelativePath || f.name,
      );
      const { created } = await enqueueFolder(pdfs, paths, targetFolderId, {
        onAccepted: opts?.onAccepted,
      });
      if (created > 0) await refresh();
      return created > 0;
    },
    [enqueueFolder, refresh],
  );

  const createNewFolder = useCallback(
    async (name: string, parentId: number | null) => {
      const created = await createFolder(name, parentId);
      await refresh();
      toast.success(`Created folder "${created.name}"`);
      return created;
    },
    [refresh],
  );

  const renameFolderItem = useCallback(
    async (id: number, nextName: string) => {
      const updated = await renameFolder(id, nextName);
      patchFolder(id, { name: updated.name });
      void refresh();
      toast.success("Folder renamed");
    },
    [patchFolder, refresh],
  );

  const renameDocumentItem = useCallback(
    async (id: number, nextTitle: string) => {
      const updated = await renameDocument(id, nextTitle);
      patchDocument(id, { title: updated.title });
      toast.success("Document renamed");
    },
    [patchDocument],
  );

  const renameClipItem = useCallback(
    async (id: number, nextTitle: string) => {
      const updated = await updateWebClip(id, { title: nextTitle });
      patchClip?.(id, { title: updated.title });
      toast.success("Article renamed");
    },
    [patchClip],
  );

  const updateMetadata = useCallback(
    async (id: number, patch: DocumentMetadataPatch) => {
      const updated = await updateDocumentMetadata(id, patch);
      patchDocument(id, {
        extracted_title: updated.extracted_title ?? "",
        author: updated.author ?? "",
        publication_year: updated.publication_year ?? null,
        journal: updated.journal ?? "",
        doi: updated.doi ?? "",
        updated_at: updated.updated_at,
      });
      toast.success("Metadata updated");
      return updated;
    },
    [patchDocument],
  );

  const moveItems = useCallback(
    async (items: MoveTargetItems, destFolderId: number | null): Promise<boolean> => {
      const rawDocIds = items.docIds ?? [];
      const rawFolderIds = items.folderIds ?? [];
      const rawClipIds = items.clipIds ?? [];
      if (rawDocIds.length === 0 && rawFolderIds.length === 0 && rawClipIds.length === 0) {
        return false;
      }

      const docMap = new Map((index?.documents ?? []).map((d) => [d.id, d]));
      const clipMap = new Map((index?.web_clips ?? []).map((c) => [c.id, c]));
      const trees = index
        ? buildFolderTrees(index.folders, index.documents, index.web_clips ?? [])
        : null;

      // Reject dropping a folder into itself or one of its own descendants.
      if (destFolderId !== null && trees) {
        for (const fid of rawFolderIds) {
          if (fid === destFolderId || trees.descendantFolderIds(fid).has(destFolderId)) {
            toast.error("You can't move a folder into itself or a subfolder.");
            return false;
          }
        }
      } else if (destFolderId !== null && rawFolderIds.includes(destFolderId)) {
        toast.error("You can't move a folder into itself.");
        return false;
      }

      // Skip items that are not owned or already in the destination folder.
      const docIds = rawDocIds.filter((id) => {
        const d = docMap.get(id);
        if (d && d.my_role !== "owner") return false;
        if (d && (d.folder ?? null) === destFolderId) return false;
        return true;
      });
      const folderIds = rawFolderIds.filter((id) => {
        const f = trees?.byId.get(id);
        if (f && f.my_role !== "owner") return false;
        if (f && (f.parent ?? null) === destFolderId) return false;
        return true;
      });
      const clipIds = rawClipIds.filter((id) => {
        const c = clipMap.get(id);
        if (c && c.my_role !== "owner") return false;
        if (c && (c.folder ?? null) === destFolderId) return false;
        return true;
      });

      if (docIds.length === 0 && folderIds.length === 0 && clipIds.length === 0) return false;

      const destName =
        destFolderId === null ? "My Library" : (trees?.byId.get(destFolderId)?.name ?? "folder");
      const counts = { docs: docIds.length, folders: folderIds.length, clips: clipIds.length };
      const progress = startMoveProgressToast(counts, destName);
      const tracked = <T>(promise: Promise<T>) => promise.finally(progress.tick);

      const [docResults, folderResults, clipResults] = await Promise.all([
        Promise.allSettled(docIds.map((id) => tracked(moveDocument(id, destFolderId)))),
        Promise.allSettled(folderIds.map((id) => tracked(moveFolder(id, destFolderId)))),
        Promise.allSettled(clipIds.map((id) => tracked(updateWebClip(id, { folder: destFolderId })))),
      ]);

      const pendingUnshareDocs: number[] = [];
      const pendingUnshareFolders: number[] = [];
      const pendingUnshareClips: number[] = [];
      let sampleUnshare: MoveUnshareError | null = null;
      let movedCount = 0;
      let firstError: string | null = null;

      docResults.forEach((res, i) => {
        if (res.status === "fulfilled") {
          movedCount += 1;
        } else {
          const unshare = isMoveUnshareRequired(res.reason);
          if (unshare) {
            pendingUnshareDocs.push(docIds[i]);
            if (!sampleUnshare) sampleUnshare = unshare;
          } else if (!firstError) {
            firstError = apiErrorMessage(res.reason, "Couldn't move document.");
          }
        }
      });

      folderResults.forEach((res, i) => {
        if (res.status === "fulfilled") {
          movedCount += 1;
        } else {
          const unshare = isMoveUnshareRequired(res.reason);
          if (unshare) {
            pendingUnshareFolders.push(folderIds[i]);
            if (!sampleUnshare) sampleUnshare = unshare;
          } else if (!firstError) {
            firstError = apiErrorMessage(res.reason, "Couldn't move folder.");
          }
        }
      });

      clipResults.forEach((res, i) => {
        if (res.status === "fulfilled") {
          movedCount += 1;
        } else {
          const unshare = isMoveUnshareRequired(res.reason);
          if (unshare) {
            pendingUnshareClips.push(clipIds[i]);
            if (!sampleUnshare) sampleUnshare = unshare;
          } else if (!firstError) {
            firstError = apiErrorMessage(res.reason, "Couldn't move article.");
          }
        }
      });

      // The toast turns into the result once the list has refreshed, so both change together.
      if (movedCount > 0) {
        onClearSelection?.();
        await refresh();
      }
      if (firstError) {
        progress.error(
          movedCount > 0 ? `${movedLabel(counts, movedCount, destName)}. ${firstError}` : firstError,
        );
      } else if (movedCount > 0) {
        progress.success(movedLabel(counts, movedCount, destName));
      } else {
        progress.dismiss();
      }

      const pendingTotal =
        pendingUnshareDocs.length + pendingUnshareFolders.length + pendingUnshareClips.length;
      if (pendingTotal > 0) {
        const isSingle = pendingTotal === 1;
        const singleIsFolder = isSingle && pendingUnshareFolders.length === 1;
        const singleIsClip = isSingle && pendingUnshareClips.length === 1;
        const sampleData = (sampleUnshare as MoveUnshareError | null)?.response?.data;
        const users = sampleData?.shared_users?.map((u) => u.username).join(", ") || "";
        const shareCount = sampleData?.share_count ?? 1;

        const description = isSingle
          ? singleIsFolder
            ? `This folder or an item inside it is shared with ${shareCount} ${
                shareCount === 1 ? "person" : "people"
              }${users ? ` (${users})` : ""}.\n\nMoving it here will unshare the folder and its contents.`
            : `This ${singleIsClip ? "article" : "document"} is shared with ${shareCount} ${
                shareCount === 1 ? "person" : "people"
              }${users ? ` (${users})` : ""}.\n\nMoving it here will remove those shares.`
          : `${pendingTotal} selected items are shared or contain shared items. Moving them here will remove their shares.`;

        setConfirmPrompt({
          title: isSingle
            ? singleIsFolder
              ? "Move and unshare folder?"
              : singleIsClip
                ? "Move and unshare article?"
                : "Move and unshare document?"
            : "Move and unshare items?",
          description,
          confirmLabel: "Move and unshare",
          variant: "destructive",
          onConfirm: async () => {
            const confirmCounts = {
              docs: pendingUnshareDocs.length,
              folders: pendingUnshareFolders.length,
              clips: pendingUnshareClips.length,
            };
            const confirmProgress = startMoveProgressToast(confirmCounts, destName);
            const settled = await Promise.allSettled([
              ...pendingUnshareDocs.map((id) =>
                moveDocument(id, destFolderId, { confirm_unshare: true }).finally(
                  confirmProgress.tick,
                ),
              ),
              ...pendingUnshareFolders.map((id) =>
                moveFolder(id, destFolderId, { confirm_unshare: true }).finally(
                  confirmProgress.tick,
                ),
              ),
              ...pendingUnshareClips.map((id) =>
                updateWebClip(id, { folder: destFolderId }, { confirmUnshare: true }).finally(
                  confirmProgress.tick,
                ),
              ),
            ]);
            const moved = settled.filter((r) => r.status === "fulfilled").length;
            onClearSelection?.();
            await refresh();
            const failed = settled.find((r) => r.status === "rejected");
            if (failed && failed.status === "rejected") {
              const reason = apiErrorMessage(failed.reason, "Some items couldn't be moved.");
              confirmProgress.error(
                moved > 0 ? `${movedLabel(confirmCounts, moved, destName)}. ${reason}` : reason,
              );
            } else {
              confirmProgress.success(movedLabel(confirmCounts, moved, destName));
            }
          },
        });
      }

      return movedCount > 0;
    },
    [index, onClearSelection, refresh],
  );

  const deleteItems = useCallback(
    (
      items: DeleteTargetItems,
      opts?: { currentFolderId?: number | null; onCurrentFolderDeleted?: () => void },
    ) => {
      const docIds = items.docIds ?? [];
      const folderIds = items.folderIds ?? [];
      const clipIds = items.clipIds ?? [];
      const total = docIds.length + folderIds.length + clipIds.length;
      if (total === 0) return;

      const docMap = new Map((index?.documents ?? []).map((d) => [d.id, d]));
      const folderMap = new Map((index?.folders ?? []).map((f) => [f.id, f]));
      const clipMap = new Map((index?.web_clips ?? []).map((c) => [c.id, c]));

      const ownedDocIds: number[] = [];
      const sharedDocIds: number[] = [];
      for (const id of docIds) {
        const d = docMap.get(id);
        if (d && d.my_role !== "owner") sharedDocIds.push(id);
        else ownedDocIds.push(id);
      }

      const ownedFolderIds: number[] = [];
      const sharedFolderIds: number[] = [];
      for (const id of folderIds) {
        const f = folderMap.get(id);
        if (f && f.my_role !== "owner") sharedFolderIds.push(id);
        else ownedFolderIds.push(id);
      }

      const ownedClipIds: number[] = [];
      const sharedClipIds: number[] = [];
      for (const id of clipIds) {
        const c = clipMap.get(id);
        if (c && c.my_role !== "owner") sharedClipIds.push(id);
        else ownedClipIds.push(id);
      }

      const allShared =
        ownedDocIds.length === 0 && ownedFolderIds.length === 0 && ownedClipIds.length === 0;
      const singleDoc = total === 1 && docIds.length === 1 ? docMap.get(docIds[0]) : undefined;
      const singleFolder =
        total === 1 && folderIds.length === 1 ? folderMap.get(folderIds[0]) : undefined;
      const singleClip = total === 1 && clipIds.length === 1 ? clipMap.get(clipIds[0]) : undefined;

      let title: string;
      let description: string;
      let confirmLabel: string;

      if (singleDoc) {
        const label = singleDoc.extracted_title || singleDoc.title;
        if (singleDoc.my_role !== "owner") {
          title = "Remove from shared";
          description = `Remove "${label}" from your Shared with me list? You can be re-invited by the owner later.`;
          confirmLabel = "Remove";
        } else {
          title = "Delete document";
          description = `Permanently delete "${label}"? Its annotations and AI history will also be removed.`;
          confirmLabel = "Delete";
        }
      } else if (singleClip) {
        const label = clipDisplayTitle(singleClip);
        if (singleClip.my_role !== "owner") {
          title = "Remove from shared";
          description = `Remove "${label}" from your Shared with me list? You can be re-invited by the owner later.`;
          confirmLabel = "Remove";
        } else {
          title = "Delete article";
          description = `Permanently delete "${label}"? Its saved content and AI chat history will also be removed.`;
          confirmLabel = "Delete";
        }
      } else if (singleFolder) {
        if (singleFolder.my_role !== "owner") {
          title = "Remove from shared";
          description = `Remove "${singleFolder.name}" from your Shared with me list? You can be re-invited by the owner later.`;
          confirmLabel = "Remove";
        } else {
          title = "Delete folder";
          description = `Delete "${singleFolder.name}" and all folders, papers, and articles inside it? This cannot be undone.`;
          confirmLabel = "Delete folder";
        }
      } else if (allShared) {
        title = `Remove ${total} shared items`;
        description = `Remove ${total} selected items from your Shared with me list?`;
        confirmLabel = "Remove";
      } else {
        title = `Delete ${total} items`;
        description = `Permanently delete ${total} selected items?${
          ownedFolderIds.length > 0 ? " Deleting folders also deletes all contents inside them." : ""
        }${
          sharedDocIds.length + sharedFolderIds.length + sharedClipIds.length > 0
            ? " Shared items will be removed from your Shared with me list."
            : ""
        }`;
        confirmLabel = "Delete";
      }

      setConfirmPrompt({
        title,
        description,
        confirmLabel,
        variant: "destructive",
        onConfirm: async () => {
          const settled = await Promise.allSettled([
            ...ownedDocIds.map((id) => deleteDocument(id).then(() => forget(id))),
            ...sharedDocIds.map((id) => removeMyShareAccess("document", id)),
            ...ownedFolderIds.map((id) => deleteFolder(id)),
            ...sharedFolderIds.map((id) => removeMyShareAccess("folder", id)),
            ...ownedClipIds.map((id) => deleteWebClip(id)),
            ...sharedClipIds.map((id) => removeMyShareAccess("web_clip", id)),
          ]);

          const failures = settled.filter((r) => r.status === "rejected");
          onClearSelection?.();

          if (
            opts?.currentFolderId != null &&
            (ownedFolderIds.includes(opts.currentFolderId) ||
              sharedFolderIds.includes(opts.currentFolderId))
          ) {
            opts.onCurrentFolderDeleted?.();
          }

          await refresh();
          void refreshUsage();

          if (failures.length > 0) {
            const firstReason = failures[0].status === "rejected" ? failures[0].reason : null;
            toast.error(apiErrorMessage(firstReason, "Some items couldn't be deleted."));
          } else if (singleDoc) {
            toast.success(singleDoc.my_role !== "owner" ? "Removed from shared items" : "Document deleted");
          } else if (singleClip) {
            toast.success(singleClip.my_role !== "owner" ? "Removed from shared items" : "Article deleted");
          } else if (singleFolder) {
            toast.success(
              singleFolder.my_role !== "owner"
                ? "Removed from shared items"
                : `Deleted folder "${singleFolder.name}"`,
            );
          } else {
            toast.success(allShared ? `Removed ${total} items` : `Deleted ${total} items`);
          }
        },
      });
    },
    [forget, index, onClearSelection, refresh, refreshUsage],
  );

  const removeShared = useCallback(
    (
      kind: "folder" | "document" | "web_clip",
      id: number,
      label: string,
      onDone?: () => void,
    ) => {
      setConfirmPrompt({
        title: "Remove from shared",
        description: `Remove "${label}" from your Shared with me list? You can be re-invited by the owner later.`,
        confirmLabel: "Remove",
        variant: "destructive",
        onConfirm: async () => {
          try {
            await removeMyShareAccess(kind, id);
            onDone?.();
            await refresh();
            toast.success("Removed from shared items");
          } catch (err) {
            toast.error(apiErrorMessage(err, "Couldn't remove item from shared."));
          }
        },
      });
    },
    [refresh],
  );

  const trackRetriedDocument = useCallback(
    (doc: Pick<IndexDocument | Document, "id" | "title" | "extracted_title" | "size_bytes" | "folder">) => {
      track(doc.id, {
        title: doc.extracted_title || doc.title,
        size: doc.size_bytes ?? 0,
        folderId: doc.folder ?? null,
      });
      void refresh();
    },
    [refresh, track],
  );

  const retryProcessing = useCallback(
    async (docId: number) => {
      const queued = uploadQueue.items.find((i) => i.docId === docId);
      if (queued) {
        await uploadQueue.retry(queued.key);
        return;
      }
      try {
        await retryDocumentProcessing(docId);
        const doc = index?.documents.find((d) => d.id === docId);
        if (doc) trackRetriedDocument(doc);
        else {
          track(docId, { title: "Paper" });
          void refresh();
        }
      } catch (err) {
        toast.error(apiErrorMessage(err, "Couldn't retry processing."));
      }
    },
    [index, refresh, track, trackRetriedDocument, uploadQueue],
  );

  const retryAllAttention = useCallback(
    async (docIds: readonly number[]) => {
      if (docIds.length === 0) return;
      const settled = await Promise.allSettled(
        docIds.map(async (id) => {
          await retryDocumentProcessing(id);
          const doc = index?.documents.find((d) => d.id === id);
          track(id, {
            title: doc ? doc.extracted_title || doc.title : "Paper",
            size: doc?.size_bytes ?? 0,
            folderId: doc?.folder ?? null,
          });
        }),
      );
      const okCount = settled.filter((r) => r.status === "fulfilled").length;
      const firstFail = settled.find((r) => r.status === "rejected");
      if (okCount > 0) {
        toast.success(`Retrying ${okCount} ${okCount === 1 ? "paper" : "papers"}`);
        void refresh();
      }
      if (firstFail && firstFail.status === "rejected") {
        toast.error(apiErrorMessage(firstFail.reason, "Some papers couldn't be retried."));
      }
    },
    [index, refresh, track],
  );

  const cancelProcessing = useCallback(
    async (docId: number) => {
      try {
        await cancelDocumentProcessing(docId);
        forget(docId);
        removeItemsLocally?.({ docIds: [docId] });
        toast.success("Processing cancelled");
        void refresh();
        void refreshUsage();
      } catch (err) {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 404) {
          forget(docId);
          removeItemsLocally?.({ docIds: [docId] });
          void refresh();
          void refreshUsage();
          return;
        }
        toast.error(apiErrorMessage(err, "Couldn't cancel processing."));
      }
    },
    [forget, refresh, refreshUsage, removeItemsLocally],
  );

  return {
    confirmPrompt,
    dismissConfirm,
    uploadFiles,
    uploadFolderFiles,
    createNewFolder,
    renameFolderItem,
    renameDocumentItem,
    renameClipItem,
    updateMetadata,
    moveItems,
    deleteItems,
    removeShared,
    retryProcessing,
    retryAllAttention,
    cancelProcessing,
    trackRetriedDocument,
  };
}
