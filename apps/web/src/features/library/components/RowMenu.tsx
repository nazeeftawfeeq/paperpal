import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  MoreHorizontal,
  FolderOpen,
  Pencil,
  Trash2,
  FileText,
  ArrowRight,
  Share2,
  FileDown,
  ExternalLink,
  Copy,
} from "lucide-react";
import { Link, type To } from "react-router-dom";

type RowMenuProps = {
  kind: "folder" | "doc" | "webclip";
  onOpen?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
  onMove?: () => void;
  onShare?: () => void;
  onExport?: () => void;
  onOpenUrl?: () => void; // For webclips: open URL in new tab
  onCopyUrl?: () => void; // For webclips: copy URL to clipboard
  docTo?: To;
  docState?: unknown;
  isOwned?: boolean; // If false, shows "Remove" instead of "Delete"
};

export function RowMenu({
  kind,
  onOpen,
  onRename,
  onDelete,
  onMove,
  onShare,
  onExport,
  onOpenUrl,
  onCopyUrl,
  docTo,
  docState,
  isOwned = true,
}: RowMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();

    // Close any open context menus first
    const ctxEvt = new CustomEvent("closeContextMenus");
    window.dispatchEvent(ctxEvt);

    // Close all other row menus before opening this one
    const rowEvt = new CustomEvent("closeAllRowMenus");
    window.dispatchEvent(rowEvt);

    if (!isOpen && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();

      // Menu dimensions
      const menuWidth = 180;
      const menuHeight = 200;

      // Position menu to the LEFT of the button to prevent overflow
      // Since the button is in the actions column at the far right
      let x = rect.left - menuWidth - 4;
      let y = rect.bottom + 4;

      // If menu goes off left edge, align to right of button
      if (x < 0) {
        x = rect.right + 4;
      }

      // If still off right edge, align to right edge of viewport
      if (x + menuWidth > window.innerWidth) {
        x = window.innerWidth - menuWidth - 8;
      }

      // If menu goes off bottom, position above button
      if (y + menuHeight > window.innerHeight) {
        y = rect.top - menuHeight - 4;
      }

      // Ensure menu stays within viewport
      x = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
      y = Math.max(8, y);

      setPosition({ x, y });
    }

    setIsOpen(!isOpen);
  };

  useEffect(() => {
    const handleCloseAll = () => setIsOpen(false);
    window.addEventListener("closeAllRowMenus", handleCloseAll);
    return () => window.removeEventListener("closeAllRowMenus", handleCloseAll);
  }, []);

  // Close menu when clicking outside
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (
        menuRef.current &&
        !menuRef.current.contains(e.target as Node) &&
        buttonRef.current &&
        !buttonRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    // Small delay to prevent immediate close
    const timer = setTimeout(() => {
      document.addEventListener("mousedown", handleClickOutside);
    }, 0);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const menuContent = isOpen && (
    <div
      ref={menuRef}
      className="position-fixed dropdown-menu show p-1 shadow"
      style={{
        left: position.x,
        top: position.y,
        zIndex: 9999,
        minWidth: 180,
        maxWidth: 180,
      }}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      role="menu"
    >
          {kind === "webclip" ? (
            // Webclip: Open URL in new tab
            <button
              className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
              onClick={(e) => {
                e.stopPropagation();
                onOpenUrl?.();
                setIsOpen(false);
              }}
              role="menuitem"
            >
              <ExternalLink size={16} /> Open in new tab
            </button>
          ) : kind === "doc" && docTo ? (
            <Link
              to={docTo}
              state={docState}
              className="dropdown-item d-flex align-items-center gap-2 px-3 py-1 text-decoration-none"
              onClick={(e) => {
                e.stopPropagation();
                setIsOpen(false);
              }}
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
                setIsOpen(false);
              }}
              role="menuitem"
            >
              <FolderOpen size={16} /> Open
            </button>
          )}

          {kind === "webclip" && onCopyUrl && (
            <button
              className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
              onClick={(e) => {
                e.stopPropagation();
                onCopyUrl();
                setIsOpen(false);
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
                setIsOpen(false);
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
                setIsOpen(false);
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
                setIsOpen(false);
              }}
              role="menuitem"
            >
              <Share2 size={16} /> Share
            </button>
          )}

          {kind === "doc" && onExport && (
            <button
              className="dropdown-item d-flex align-items-center gap-2 w-100 text-start px-3 py-1"
              onClick={(e) => {
                e.stopPropagation();
                onExport();
                setIsOpen(false);
              }}
              role="menuitem"
            >
              <FileDown size={16} /> Export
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
                  setIsOpen(false);
                }}
                role="menuitem"
              >
                <Trash2 size={16} /> {isOwned ? "Delete" : "Remove"}
              </button>
            </>
          )}
    </div>
  );

  return (
    <>
      <button
        ref={buttonRef}
        className="btn btn-link p-1 border-0 text-muted hover-text-dark"
        aria-label="Options"
        onClick={handleToggle}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <MoreHorizontal size={18} />
      </button>

      {isOpen && createPortal(menuContent, document.body)}
    </>
  );
}
