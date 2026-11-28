import { useState } from "react";

import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { InputDialog } from "../../components/ui/input-dialog";
import type { Document, Folder } from "../../lib/api";
import { CitationsModal } from "../citations/CitationsModal";
import { ExportDialog } from "../export/ExportDialog";
import type { ExportOptions } from "../export/useExports";
import MoveModal from "./components/MoveModal";
import ShareModal from "./components/ShareModal";
import type { LibraryData } from "./useLibraryData";

export type ShareTarget = {
  kind: "folder" | "document";
  id: number;
  name: string;
  readOnly: boolean;
};

// eslint-disable-next-line react-refresh/only-export-components
export function useLibraryDialogState() {
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [renameFolderTarget, setRenameFolderTarget] = useState<Folder | null>(null);
  const [renameDocTarget, setRenameDocTarget] = useState<Document | null>(null);
  const [moveDocTarget, setMoveDocTarget] = useState<Document | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<Folder | null>(null);
  const [moveBulkOpen, setMoveBulkOpen] = useState(false);
  const [shareTarget, setShareTarget] = useState<ShareTarget | null>(null);
  const [sharesVersion, setSharesVersion] = useState(0);
  const [citeDoc, setCiteDoc] = useState<Document | null>(null);
  const [exportDoc, setExportDoc] = useState<Document | null>(null);

  return {
    createFolderOpen,
    setCreateFolderOpen,
    renameFolderTarget,
    setRenameFolderTarget,
    renameDocTarget,
    setRenameDocTarget,
    moveDocTarget,
    setMoveDocTarget,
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
  data,
  dialogs,
  onStartExport,
}: {
  data: LibraryData;
  dialogs: LibraryDialogState;
  onStartExport: (doc: Document, options: ExportOptions) => Promise<void>;
}) {
  return (
    <>
      <InputDialog
        open={dialogs.createFolderOpen}
        onOpenChange={dialogs.setCreateFolderOpen}
        title="New folder"
        placeholder="Folder name"
        confirmLabel="Create"
        onConfirm={data.createNewFolder}
      />

      <InputDialog
        open={Boolean(dialogs.renameFolderTarget)}
        onOpenChange={(open) => !open && dialogs.setRenameFolderTarget(null)}
        title="Rename folder"
        initialValue={dialogs.renameFolderTarget?.name ?? ""}
        confirmLabel="Save"
        onConfirm={async (next) => {
          if (dialogs.renameFolderTarget) {
            await data.renameFolderItem(dialogs.renameFolderTarget, next);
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
            await data.renameDocumentItem(dialogs.renameDocTarget, next);
          }
        }}
      />

      <MoveModal
        open={Boolean(dialogs.moveDocTarget)}
        currentFolderId={data.currentFolderId}
        disabledFolderIds={[]}
        onClose={() => dialogs.setMoveDocTarget(null)}
        onConfirm={async (destId) => {
          if (dialogs.moveDocTarget) {
            await data.moveDocumentItem(dialogs.moveDocTarget, destId);
          }
        }}
      />

      <MoveModal
        open={Boolean(dialogs.moveFolderTarget)}
        currentFolderId={data.currentFolderId}
        disabledFolderIds={dialogs.moveFolderTarget ? [dialogs.moveFolderTarget.id] : []}
        onClose={() => dialogs.setMoveFolderTarget(null)}
        onConfirm={async (destId) => {
          if (dialogs.moveFolderTarget) {
            await data.moveFolderItem(dialogs.moveFolderTarget, destId);
          }
        }}
      />

      <MoveModal
        open={dialogs.moveBulkOpen}
        currentFolderId={data.currentFolderId}
        disabledFolderIds={data.selectedFolderIds}
        onClose={() => dialogs.setMoveBulkOpen(false)}
        onConfirm={data.bulkMoveSelected}
      />

      <ShareModal
        isOpen={Boolean(dialogs.shareTarget)}
        kind={dialogs.shareTarget?.kind ?? "document"}
        targetId={dialogs.shareTarget?.id ?? 0}
        targetName={dialogs.shareTarget?.name ?? ""}
        readOnly={dialogs.shareTarget?.readOnly ?? false}
        onClose={() => dialogs.setShareTarget(null)}
        onSharesChange={() => {
          dialogs.bumpSharesVersion();
          void data.load();
        }}
      />

      {dialogs.citeDoc && (
        <CitationsModal
          isOpen
          onClose={() => dialogs.setCiteDoc(null)}
          document={dialogs.citeDoc}
          onDocumentUpdated={(updated) => {
            dialogs.setCiteDoc(updated);
            data.updateDocumentInState(updated);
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
        open={Boolean(data.confirmPrompt)}
        onOpenChange={(open) => !open && data.setConfirmPrompt(null)}
        title={data.confirmPrompt?.title ?? ""}
        description={data.confirmPrompt?.description ?? ""}
        confirmLabel={data.confirmPrompt?.confirmLabel ?? "Confirm"}
        variant={data.confirmPrompt?.variant ?? "destructive"}
        onConfirm={async () => {
          if (data.confirmPrompt) {
            await data.confirmPrompt.onConfirm();
          }
        }}
      />
    </>
  );
}
