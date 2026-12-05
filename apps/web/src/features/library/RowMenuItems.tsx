import {
  BookOpen,
  ExternalLink,
  FileDown,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  Info,
  Pencil,
  RotateCw,
  Share2,
  TextQuote,
  Trash2,
} from "lucide-react";

import {
  ContextMenuItem,
  ContextMenuSeparator,
} from "../../components/ui/context-menu";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../components/ui/dropdown-menu";
import type { IndexDocument, IndexFolder, IndexWebClip } from "../../lib/api";
import { clipDisplayTitle, displayTitle } from "./libraryIndex";
import { isItemOwner } from "./libraryUtils";

export interface FolderRowMenuItemsProps {
  folder: IndexFolder;
  asContext: boolean;
  isDemo: boolean;
  onOpen: (folder: IndexFolder) => void;
  onInspect: (folder: IndexFolder) => void;
  onNewSubfolder: (folder: IndexFolder) => void;
  onRename: (folder: IndexFolder) => void;
  onMove: (folder: IndexFolder) => void;
  onShare: (target: { kind: "folder"; id: number; name: string; readOnly: boolean }) => void;
  onDelete: (folder: IndexFolder) => void;
  onRemoveShared: (kind: "folder", id: number, label: string) => void;
}

export function FolderRowMenuItems({
  folder,
  asContext,
  isDemo,
  onOpen,
  onInspect,
  onNewSubfolder,
  onRename,
  onMove,
  onShare,
  onDelete,
  onRemoveShared,
}: FolderRowMenuItemsProps) {
  const Item = asContext ? ContextMenuItem : DropdownMenuItem;
  const Sep = asContext ? ContextMenuSeparator : DropdownMenuSeparator;
  const owned = isItemOwner(folder);

  return (
    <>
      <Item onSelect={() => onOpen(folder)}>
        <FolderIcon aria-hidden />
        Open folder
      </Item>
      <Item onSelect={() => onInspect(folder)}>
        <Info aria-hidden />
        Details
      </Item>
      {owned ? (
        <>
          <Sep />
          <Item disabled={isDemo} onSelect={() => onNewSubfolder(folder)}>
            <FolderPlus aria-hidden />
            New subfolder
          </Item>
          <Item disabled={isDemo} onSelect={() => onRename(folder)}>
            <Pencil aria-hidden />
            Rename
          </Item>
          <Item disabled={isDemo} onSelect={() => onMove(folder)}>
            <FolderInput aria-hidden />
            Move
          </Item>
          <Item
            disabled={isDemo}
            onSelect={() =>
              onShare({ kind: "folder", id: folder.id, name: folder.name, readOnly: false })
            }
          >
            <Share2 aria-hidden />
            Share
          </Item>
          <Sep />
          <Item
            variant="destructive"
            disabled={isDemo}
            onSelect={() => onDelete(folder)}
          >
            <Trash2 aria-hidden />
            Delete
          </Item>
        </>
      ) : (
        <>
          <Item
            onSelect={() =>
              onShare({ kind: "folder", id: folder.id, name: folder.name, readOnly: true })
            }
          >
            <Share2 aria-hidden />
            Shared with
          </Item>
          <Sep />
          <Item
            variant="destructive"
            disabled={isDemo}
            onSelect={() => onRemoveShared("folder", folder.id, folder.name)}
          >
            <Trash2 aria-hidden />
            Remove from shared
          </Item>
        </>
      )}
    </>
  );
}

export interface DocumentRowMenuItemsProps {
  doc: IndexDocument;
  asContext: boolean;
  isDemo: boolean;
  onOpen: (docId: number) => void;
  onInspect: (doc: IndexDocument) => void;
  onCite: (doc: IndexDocument) => void;
  onExport: (doc: IndexDocument) => void;
  onShare: (target: { kind: "document"; id: number; name: string; readOnly: boolean }) => void;
  onRename: (doc: IndexDocument) => void;
  onMove: (doc: IndexDocument) => void;
  onRetryProcessing: (docId: number) => void;
  onDelete: (doc: IndexDocument) => void;
  onRemoveShared: (kind: "document", id: number, label: string) => void;
}

export function DocumentRowMenuItems({
  doc,
  asContext,
  isDemo,
  onOpen,
  onInspect,
  onCite,
  onExport,
  onShare,
  onRename,
  onMove,
  onRetryProcessing,
  onDelete,
  onRemoveShared,
}: DocumentRowMenuItemsProps) {
  const Item = asContext ? ContextMenuItem : DropdownMenuItem;
  const Sep = asContext ? ContextMenuSeparator : DropdownMenuSeparator;
  const owned = isItemOwner(doc);
  const label = displayTitle(doc);
  const canRetry =
    owned &&
    !isDemo &&
    (doc.processing_status === "failed" ||
      (doc.processing_status === "completed" && doc.ai_skipped));

  return (
    <>
      <Item onSelect={() => onOpen(doc.id)}>
        <FileText aria-hidden />
        Open PDF
      </Item>
      <Item onSelect={() => onInspect(doc)}>
        <Info aria-hidden />
        Details
      </Item>
      <Sep />
      <Item onSelect={() => onCite(doc)}>
        <TextQuote aria-hidden />
        Cite
      </Item>
      <Item onSelect={() => onExport(doc)}>
        <FileDown aria-hidden />
        Export PDF
      </Item>
      <Item
        disabled={owned && isDemo}
        onSelect={() =>
          onShare({ kind: "document", id: doc.id, name: label, readOnly: !owned })
        }
      >
        <Share2 aria-hidden />
        {owned ? "Share" : "Shared with"}
      </Item>
      {canRetry && (
        <Item onSelect={() => onRetryProcessing(doc.id)}>
          <RotateCw aria-hidden />
          Retry processing
        </Item>
      )}
      {owned && (
        <>
          <Sep />
          <Item disabled={isDemo} onSelect={() => onRename(doc)}>
            <Pencil aria-hidden />
            Rename
          </Item>
          <Item disabled={isDemo} onSelect={() => onMove(doc)}>
            <FolderInput aria-hidden />
            Move
          </Item>
        </>
      )}
      <Sep />
      {owned ? (
        <Item
          variant="destructive"
          disabled={isDemo}
          onSelect={() => onDelete(doc)}
        >
          <Trash2 aria-hidden />
          Delete
        </Item>
      ) : (
        <Item
          variant="destructive"
          disabled={isDemo}
          onSelect={() => onRemoveShared("document", doc.id, label)}
        >
          <Trash2 aria-hidden />
          Remove from shared
        </Item>
      )}
    </>
  );
}

export interface WebClipRowMenuItemsProps {
  clip: IndexWebClip;
  asContext: boolean;
  isDemo: boolean;
  onOpen: (clipId: number) => void;
  onInspect: (clip: IndexWebClip) => void;
  onCite: (clip: IndexWebClip) => void;
  onRename: (clip: IndexWebClip) => void;
  onMove: (clip: IndexWebClip) => void;
  onDelete: (clip: IndexWebClip) => void;
  onRemoveShared: (kind: "web_clip", id: number, label: string) => void;
}

export function WebClipRowMenuItems({
  clip,
  asContext,
  isDemo,
  onOpen,
  onInspect,
  onCite,
  onRename,
  onMove,
  onDelete,
  onRemoveShared,
}: WebClipRowMenuItemsProps) {
  const Item = asContext ? ContextMenuItem : DropdownMenuItem;
  const Sep = asContext ? ContextMenuSeparator : DropdownMenuSeparator;
  const owned = clip.my_role === "owner";
  const label = clipDisplayTitle(clip);

  return (
    <>
      <Item onSelect={() => onOpen(clip.id)}>
        <BookOpen aria-hidden />
        Read article
      </Item>
      <Item onSelect={() => window.open(clip.url, "_blank", "noopener,noreferrer")}>
        <ExternalLink aria-hidden />
        Open original
      </Item>
      <Item onSelect={() => onInspect(clip)}>
        <Info aria-hidden />
        Details
      </Item>
      <Sep />
      <Item onSelect={() => onCite(clip)}>
        <TextQuote aria-hidden />
        Copy citation
      </Item>
      {owned && (
        <>
          <Sep />
          <Item disabled={isDemo} onSelect={() => onRename(clip)}>
            <Pencil aria-hidden />
            Rename
          </Item>
          <Item disabled={isDemo} onSelect={() => onMove(clip)}>
            <FolderInput aria-hidden />
            Move
          </Item>
        </>
      )}
      <Sep />
      {owned ? (
        <Item
          variant="destructive"
          disabled={isDemo}
          onSelect={() => onDelete(clip)}
        >
          <Trash2 aria-hidden />
          Delete
        </Item>
      ) : (
        <Item
          variant="destructive"
          disabled={isDemo}
          onSelect={() => onRemoveShared("web_clip", clip.id, label)}
        >
          <Trash2 aria-hidden />
          Remove from shared
        </Item>
      )}
    </>
  );
}
