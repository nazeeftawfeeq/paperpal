import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  MoreVertical,
  FolderOpen,
  Pencil,
  Trash2,
  FileText,
  ArrowRight,
  Share2,
} from "lucide-react";
import { Link, type To } from "react-router-dom";

type RowMenuProps = {
  kind: "folder" | "doc";
  onOpen?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onMove?: () => void;
  onShare?: () => void;
  docTo?: To;
  docState?: unknown;
};

export function RowMenu({
  kind,
  onOpen,
  onRename,
  onDelete,
  onMove,
  onShare,
  docTo,
  docState,
}: RowMenuProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        asChild
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <button
          className="btn btn-link p-1 border-0 text-muted hover-text-dark"
          aria-label="Options"
        >
          <MoreVertical size={18} />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={4}
          className="dropdown-menu show p-1 shadow"
          style={{ zIndex: 9999, minWidth: 160 }}
        >
          {kind === "doc" && docTo ? (
            <Link
              to={docTo}
              state={docState}
              className="dropdown-item d-flex align-items-center gap-2 px-3 py-1 text-decoration-none"
              onClick={(e) => e.stopPropagation()}
              role="menuitem"
            >
              <FileText size={16} /> Open
            </Link>
          ) : (
            <button
              className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
              onClick={(e) => {
                e.stopPropagation();
                onOpen?.();
              }}
              role="menuitem"
            >
              <FolderOpen size={16} /> Open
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

          {onDelete && (
            <>
              <div className="dropdown-divider" />
              <button
                className="dropdown-item text-danger d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete();
                }}
                role="menuitem"
              >
                <Trash2 size={16} /> Delete
              </button>
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
