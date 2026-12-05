import { useState } from "react";

import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { InputDialog } from "../../components/ui/input-dialog";
import type { Document, IndexDocument, IndexFolder, IndexWebClip } from "../../lib/api";
import { CitationsModal } from "../citations/CitationsModal";
import { ExportDialog } from "../export/ExportDialog";
import type { ExportOptions } from "../export/useExports";
import MoveModal from "./components/MoveModal";
import ShareModal from "./components/ShareModal";
import type { FolderTrees } from "./libraryIndex";
import type { ConfirmPrompt } from "./types";
import { clearDocumentDetailCache, invalidateCachedDocument } from "./useDocumentDetail";
import type { UseLibraryActionsResult } from "./useLibraryActions";

export type ShareTarget = {
  kind: "folder" | "document";
  id: number;
  name: string;
  readOnly: boolean;
};

export type CreateFolderTarget = {
  parentId: number | null;
  parentName?: string;
};

// eslint-disable-next-line react-refresh/only-export-components
export function useLibraryDialogState() {
  const [createFolderTarget, setCreateFolderTarget] = useState<CreateFolderTarget | null>(null);
  const [renameFolderTarget, setRenameFolderTarget] = useState<IndexFolder | null>(null);
  const [renameDocTarget, setRenameDocTarget] = useState<IndexDocument | null>(null);
  const [renameClipTarget, setRenameClipTarget] = useState<IndexWebClip | null>(null);
  const [moveDocTarget, setMoveDocTarget] = useState<IndexDocument | null>(null);
  const [moveClipTarget, setMoveClipTarget] = useState<IndexWebClip | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<IndexFolder | null>(null);
  const [moveBulkOpen, setMoveBulkOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [sharesVersion, setSharesVersion] = useState(0);
  const [citeDoc, setCiteDoc] = useState<Document | null>(null);
  const [exportDoc, setExportDoc] = useState<IndexDocument | null>(null);

  return {
    createFolderTarget,
    setCreateFolderTarget,
    renameFolderTarget,
    setRenameFolderTarget,
    renameDocTarget,
    setRenameDocTarget,
    renameClipTarget,
    setRenameClipTarget,
    moveDocTarget,
    setMoveDocTarget,
    moveClipTarget,
    setMoveClipTarget,
    moveFolderTarget,
    setMoveFolderTarget,
    moveBulkOpen,
    setMoveBulkOpen,
    shareTarget,
    setShareTarget,
    sharesVersion,
    bumpSharesVersion: () => setSharesVersion((v) => v + 1),
    citeDoc,
    setCiteDoc,
    exportDoc,
    setExportDoc,
  };
}

export type LibraryDialogState = ReturnType<typeof useLibraryDialogState>;

export function LibraryDialogs({
  actions,
  dialogs,
  trees,
  selectedOwnedDocIds,
  selectedOwnedFolderIds,
  selectedOwnedClipIds,
  bulkSourceFolderId,
  confirmPrompt,
  onDismissConfirm,
  onIndexChanged,
  onStartExport,
  onDocumentMetadataUpdated,
}: {
  actions: UseLibraryActionsResult;
  dialogs: LibraryDialogState;
  trees: FolderTrees;
  selectedOwnedDocIds: readonly number[];
  selectedOwnedFolderIds: readonly number[];
  selectedOwnedClipIds: readonly number[];
  /** The one folder every selected owned item is in, or `undefined` when they differ. */
  bulkSourceFolderId: number | null | undefined;
  confirmPrompt: ConfirmPrompt | null;
  onDismissConfirm: () => void;
  onIndexChanged: () => void | Promise<unknown>;
  onStartExport: (doc: IndexDocument, options: ExportOptions) => Promise<void>;
  onDocumentMetadataUpdated: (updated: Document) => void;
}) {
  const disabledMoveFolderIds = dialogs.moveFolderTarget
    ? Array.from(trees.descendantFolderIds(dialogs.moveFolderTarget.id)).concat(
        dialogs.moveFolderTarget.id,
      )
    : [];
  const bulkCount =
    selectedOwnedDocIds.length + selectedOwnedFolderIds.length + selectedOwnedClipIds.length;

  const disabledBulkFolderIds = selectedOwnedFolderIds.flatMap((id) =>
    Array.from(trees.descendantFolderIds(id)),
  );

  return (
    <>
      <InputDialog
        open={Boolean(dialogs.createFolderTarget)}
        onOpenChange={(open) => !open && dialogs.setCreateFolderTarget(null)}
        title={dialogs.createFolderTarget?.parentName ? "New subfolder" : "New folder"}
        description={
          dialogs.createFolderTarget?.parentName
            ? `Inside "${dialogs.createFolderTarget.parentName}"`
            : undefined
        }
        placeholder="Folder name"
        confirmLabel="Create"
        onConfirm={async (name) => {
          await actions.createNewFolder(name, dialogs.createFolderTarget?.parentId ?? null);
        }}
      />

      <InputDialog
        open={Boolean(dialogs.renameFolderTarget)}
        onOpenChange={(open) => !open && dialogs.setRenameFolderTarget(null)}
        title="Rename folder"
        initialValue={dialogs.renameFolderTarget?.name ?? ""}
        confirmLabel="Save"
        onConfirm={async (next) => {
          if (dialogs.renameFolderTarget) {
            await actions.renameFolderItem(dialogs.renameFolderTarget.id, next);
          }
        }}
      />

      <InputDialog
        open={Boolean(dialogs.renameDocTarget)}
        onOpenChange={(open) => !open && dialogs.setRenameDocTarget(null)}
        title="Rename PDF"
        initialValue={dialogs.renameDocTarget?.title ?? ""}
        confirmLabel="Save"
        onConfirm={async (next) => {
          if (dialogs.renameDocTarget) {
            await actions.renameDocumentItem(dialogs.renameDocTarget.id, next);
          }
        }}
      />

      <InputDialog
        open={Boolean(dialogs.renameClipTarget)}
        onOpenChange={(open) => !open && dialogs.setRenameClipTarget(null)}
        title="Rename article"
        initialValue={dialogs.renameClipTarget?.title ?? ""}
        confirmLabel="Save"
        onConfirm={async (next) => {
          if (dialogs.renameClipTarget) {
            await actions.renameClipItem(dialogs.renameClipTarget.id, next);
          }
        }}
      />

      <MoveModal
        open={Boolean(dialogs.moveDocTarget)}
        trees={trees}
        sourceFolderId={dialogs.moveDocTarget ? dialogs.moveDocTarget.folder : undefined}
        onCreateFolder={actions.createNewFolder}
        onClose={() => dialogs.setMoveDocTarget(null)}
        onConfirm={async (destId) => {
          if (dialogs.moveDocTarget) {
            await actions.moveItems({ docIds: [dialogs.moveDocTarget.id] }, destId);
          }
        }}
      />

      <MoveModal
        open={Boolean(dialogs.moveClipTarget)}
        title="Move article"
        trees={trees}
        sourceFolderId={dialogs.moveClipTarget ? dialogs.moveClipTarget.folder : undefined}
        onCreateFolder={actions.createNewFolder}
        onClose={() => dialogs.setMoveClipTarget(null)}
        onConfirm={async (destId) => {
          if (dialogs.moveClipTarget) {
            await actions.moveItems({ clipIds: [dialogs.moveClipTarget.id] }, destId);
          }
        }}
      />

      <MoveModal
        open={Boolean(dialogs.moveFolderTarget)}
        trees={trees}
        sourceFolderId={dialogs.moveFolderTarget ? dialogs.moveFolderTarget.parent : undefined}
        disabledFolderIds={disabledMoveFolderIds}
        onCreateFolder={actions.createNewFolder}
        onClose={() => dialogs.setMoveFolderTarget(null)}
        onConfirm={async (destId) => {
          if (dialogs.moveFolderTarget) {
            await actions.moveItems({ folderIds: [dialogs.moveFolderTarget.id] }, destId);
          }
        }}
      />

      <MoveModal
        open={dialogs.moveBulkOpen}
        title={`Move ${bulkCount} ${bulkCount === 1 ? "item" : "items"}`}
        trees={trees}
        sourceFolderId={bulkSourceFolderId}
        disabledFolderIds={disabledBulkFolderIds}
        onCreateFolder={actions.createNewFolder}
        onClose={() => dialogs.setMoveBulkOpen(false)}
        onConfirm={async (destId) => {
          await actions.moveItems(
            {
              docIds: selectedOwnedDocIds,
              folderIds: selectedOwnedFolderIds,
              clipIds: selectedOwnedClipIds,
            },
            destId,
          );
        }}
      />

      <ShareModal
        isOpen={Boolean(dialogs.shareTarget)}
        kind={dialogs.shareTarget?.kind ?? "document"}
        targetId={dialogs.shareTarget?.id ?? 0}
        targetName={dialogs.shareTarget?.name ?? ""}
        readOnly={dialogs.shareTarget?.readOnly ?? false}
        onClose={() => dialogs.setShareTarget(null)}
        onSharesChange={() => {
          if (dialogs.shareTarget?.kind === "document") {
            invalidateCachedDocument(dialogs.shareTarget.id);
          } else if (dialogs.shareTarget?.kind === "folder") {
            clearDocumentDetailCache();
          }
          dialogs.bumpSharesVersion();
          void onIndexChanged();
        }}
      />

      {dialogs.citeDoc && (
        <CitationsModal
          isOpen
          onClose={() => dialogs.setCiteDoc(null)}
          document={dialogs.citeDoc}
          onDocumentUpdated={(updated) => {
            dialogs.setCiteDoc(updated);
            onDocumentMetadataUpdated(updated);
          }}
        />
      )}

      {dialogs.exportDoc && (
        <ExportDialog
          open
          onOpenChange={(open) => !open && dialogs.setExportDoc(null)}
          documentTitle={dialogs.exportDoc.extracted_title || dialogs.exportDoc.title}
          pageCount={dialogs.exportDoc.page_count || undefined}
          onExport={(opts) => onStartExport(dialogs.exportDoc!, opts)}
        />
      )}

      <ConfirmDialog
        open={Boolean(confirmPrompt)}
        onOpenChange={(open) => !open && onDismissConfirm()}
        title={confirmPrompt?.title ?? ""}
        description={confirmPrompt?.description ?? ""}
        confirmLabel={confirmPrompt?.confirmLabel ?? "Confirm"}
        variant={confirmPrompt?.variant ?? "destructive"}
        onConfirm={async () => {
          if (confirmPrompt) {
            await confirmPrompt.onConfirm();
          }
        }}
      />
    </>
  );
}
