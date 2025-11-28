import { useState, useRef, useEffect } from "react";
import {
  MoreHorizontal,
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
  isOwned?: boolean; // If false, shows "Remove" instead of "Delete"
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

      // Calculate position - align to the right of the button
      let x = rect.right;
      let y = rect.bottom + 4;

      // CRITICAL FIX: Adjust if menu would overflow viewport
      // Use window.innerWidth (visible viewport) not document width
      const menuWidth = 180; // estimated menu width
      const menuHeight = 200; // estimated menu height

      // If menu goes off right edge, align to left edge of button instead
      if (x + menuWidth > window.innerWidth) {
        x = rect.left - menuWidth;
      }

      // If still off-screen (button too far left), align to right edge of viewport
      if (x < 0) {
        x = window.innerWidth - menuWidth - 8;
      }

      // If menu goes off bottom, position above button
      if (y + menuHeight > window.innerHeight) {
        y = rect.top - menuHeight - 4;
      }

      // Clamp to viewport bounds with padding
      x = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 8));
      y = Math.max(8, Math.min(y, window.innerHeight - menuHeight - 8));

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

      {isOpen && (
        <div
          ref={menuRef}
          className="position-fixed dropdown-menu show p-1 shadow"
          style={{
            left: position.x,
            top: position.y,
            zIndex: 9999,
            minWidth: 160,
          }}
          onClick={(e) => e.stopPropagation()}
          role="menu"
        >
          {kind === "doc" && docTo ? (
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
      )}
    </>
  );
}
