import {
  FolderOpen,
  Pencil,
  Trash2,
  FileText,
  ArrowRight,
  Share2,
  Quote,
  FileDown,
  ExternalLink,
  Copy,
} from "lucide-react";
import type { Document, Folder, WebClip } from "../../../lib/api";

type Row = 
  | { kind: "folder"; folder: Folder } 
  | { kind: "doc"; doc: Document }
  | { kind: "webclip"; clip: WebClip };

type ContextMenuProps = {
  x: number;
  y: number;
  row: Row;
  onOpen: () => void;
  onRename?: () => void;
  onDelete: () => void;
  onMove?: () => void;
  onShare?: () => void;
  onCite?: () => void;
  onExport?: () => void;
  onOpenUrl?: () => void; // For webclips: open URL in new tab
  onCopyUrl?: () => void; // For webclips: copy URL to clipboard
  isOwned?: boolean;
  currentFolderId: number | null;
};

export default function ContextMenu({
  x,
  y,
  row,
  onOpen,
  onRename,
  onDelete,
  onMove,
  onShare,
  onCite,
  onExport,
  onOpenUrl,
  onCopyUrl,
  isOwned = true,
}: ContextMenuProps) {
  const adjustedX = Math.min(x, window.innerWidth - 180);
  const adjustedY = Math.min(y, window.innerHeight - 180);

  return (
    <div
      className="position-fixed dropdown-menu show p-1 shadow"
      style={{ left: adjustedX, top: adjustedY, zIndex: 9999, minWidth: 160 }}
      onContextMenu={(e) => e.preventDefault()}
      role="menu"
    >
      {row.kind === "webclip" ? (
        // Webclip: Open URL in new tab
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onOpenUrl?.();
          }}
          role="menuitem"
        >
          <ExternalLink size={16} /> Open in new tab
        </button>
      ) : (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onOpen();
          }}
          role="menuitem"
        >
          {row.kind === "folder" ? (
            <>
              <FolderOpen size={16} /> Open
            </>
          ) : (
            <>
              <FileText size={16} /> Open
            </>
          )}
        </button>
      )}

      {row.kind === "webclip" && onCopyUrl && (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onCopyUrl();
          }}
          role="menuitem"
        >
          <Copy size={16} /> Copy URL
        </button>
      )}

      {onRename && (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onRename();
          }}
          role="menuitem"
        >
          <Pencil size={16} /> Rename
        </button>
      )}

      {onMove && (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onMove();
          }}
          role="menuitem"
        >
          <ArrowRight size={16} /> Move to…
        </button>
      )}

      {onShare && (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onShare();
          }}
          role="menuitem"
        >
          <Share2 size={16} /> Share
        </button>
      )}

      {row.kind === "doc" && onCite && (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onCite();
          }}
          role="menuitem"
        >
          <Quote size={16} /> Cite
        </button>
      )}

      {row.kind === "doc" && onExport && (
        <button
          className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
          onClick={(e) => {
            e.stopPropagation();
            onExport();
          }}
          role="menuitem"
        >
          <FileDown size={16} /> Export
        </button>
      )}

      <div className="dropdown-divider" />

      <button
        className="dropdown-item text-danger d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        role="menuitem"
      >
        <Trash2 size={16} /> {isOwned ? "Delete" : "Remove"}
      </button>
    </div>
  );
}
