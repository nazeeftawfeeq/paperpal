import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  MoreVertical,
  FolderOpen,
  Pencil,
  Trash2,
  FileText,
} from "lucide-react";
import { Link } from "react-router-dom";

type RowMenuProps = {
  kind: "folder" | "doc";
  onOpen?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  docLink?: string;
  folderLink?: string;
};

export function RowMenu({
  kind,
  onOpen,
  onRename,
  onDelete,
  docLink,
}: // folderLink,
RowMenuProps) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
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
          className="rounded border bg-white shadow-lg py-1 animate-fadeIn"
          style={{ zIndex: 9999, minWidth: 140 }}
        >
          {/* Open */}
          {kind === "doc" && docLink ? (
            <Link
              to={docLink}
              className="dropdown-item d-flex align-items-center gap-2 px-3 py-1 text-decoration-none text-dark hover-bg-light"
            >
              <FileText size={16} /> Open
            </Link>
          ) : (
            <button
              className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1 bg-transparent border-0 hover-bg-light"
              onClick={onOpen}
            >
              <FolderOpen size={16} /> Open
            </button>
          )}

          {/* Rename */}
          {onRename && (
            <button
              className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1 bg-transparent border-0 hover-bg-light"
              onClick={onRename}
            >
              <Pencil size={16} /> Rename
            </button>
          )}

          {/* Delete */}
          {onDelete && (
            <>
              <DropdownMenu.Separator className="my-1 border-top" />
              <button
                className="dropdown-item text-danger d-flex align-items-center gap-2 w-100 text-start px-3 py-1 bg-transparent border-0 hover-bg-light"
                onClick={onDelete}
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
