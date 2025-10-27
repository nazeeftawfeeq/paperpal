import { FolderOpen, Pencil, Trash2, FileText } from "lucide-react";
import type { Document, Folder } from "../../../lib/api";

type Row = { kind: "folder"; folder: Folder } | { kind: "doc"; doc: Document };

type ContextMenuProps = {
  x: number;
  y: number;
  row: Row;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
  currentFolderId: number | null;
};

export default function ContextMenu({
  x,
  y,
  row,
  onOpen,
  onRename,
  onDelete,
}: ContextMenuProps) {
  // Adjust position if menu would go off screen
  const adjustedX = Math.min(x, window.innerWidth - 160);
  const adjustedY = Math.min(y, window.innerHeight - 150);

  return (
    <div
      className="position-fixed rounded border bg-white shadow-lg py-1 animate-fadeIn"
      style={{
        left: adjustedX,
        top: adjustedY,
        zIndex: 9999,
        minWidth: 140,
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <button
        className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1 bg-transparent border-0 hover-bg-light"
        style={{ transition: "background-color 0.15s ease" }}
        onClick={(e) => {
          e.stopPropagation();
          onOpen();
        }}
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

      <button
        className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1 bg-transparent border-0 hover-bg-light"
        style={{ transition: "background-color 0.15s ease" }}
        onClick={(e) => {
          e.stopPropagation();
          onRename();
        }}
      >
        <Pencil size={16} /> Rename
      </button>

      <div className="my-1 border-top" />

      <button
        className="dropdown-item text-danger d-flex align-items-center gap-2 w-100 text-start px-3 py-1 bg-transparent border-0 hover-bg-light"
        style={{ transition: "background-color 0.15s ease" }}
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
      >
        <Trash2 size={16} /> Delete
      </button>
    </div>
  );
}
