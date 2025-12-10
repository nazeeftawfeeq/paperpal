import { useEffect, useRef, useState } from 'react';
import { Highlighter, StickyNote, BotMessageSquare } from 'lucide-react';

interface TextSelectionMenuProps {
  position: { x: number; y: number };
  onHighlight: () => void;
  onNote: () => void;
  onAskPaperPal: () => void;
  onClose: () => void;
  canAnnotate?: boolean; // Whether user can create annotations (hide highlight/note for viewers)
}

export function TextSelectionMenu({
  position,
  onHighlight,
  onNote,
  onAskPaperPal,
  onClose,
  canAnnotate = true,
}: TextSelectionMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [isHovering, setIsHovering] = useState(false);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!menuRef.current) return;

      const rect = menuRef.current.getBoundingClientRect();
      const padding = 50; // Generous padding for easier interaction

      const isNearMenu =
        e.clientX >= rect.left - padding &&
        e.clientX <= rect.right + padding &&
        e.clientY >= rect.top - padding &&
        e.clientY <= rect.bottom + padding;

      if (!isNearMenu && !isHovering) {
        onClose();
      }
    };

    // Longer delay before starting to track mouse movement
    const timer = setTimeout(() => {
      document.addEventListener('mousemove', handleMouseMove);
    }, 300);

    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousemove', handleMouseMove);
    };
  }, [onClose, isHovering]);

  return (
    <div
      ref={menuRef}
      onMouseEnter={() => setIsHovering(true)}
      onMouseLeave={() => setIsHovering(false)}
      style={{
        position: 'fixed',
        left: `${position.x}px`,
        top: `${position.y}px`,
        transform: 'translate(-50%, -100%) translateY(-8px)',
        zIndex: 10001,
        background: '#ffffff',
        borderRadius: '8px',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
        border: '1px solid #e9ecef',
        display: 'flex',
        gap: '4px',
        padding: '6px',
        animation: 'fadeIn 0.15s ease',
      }}
    >
      <style>{`
        @keyframes fadeIn {
          from {
            opacity: 0;
            transform: translate(-50%, -100%) translateY(-4px);
          }
          to {
            opacity: 1;
            transform: translate(-50%, -100%) translateY(-8px);
          }
        }

        .context-menu-btn {
          transition: all 0.15s ease;
        }

        .context-menu-btn:hover {
          background-color: #f8f9fa !important;
        }

        .context-menu-btn:active {
          background-color: #e9ecef !important;
          transform: scale(0.98);
        }
      `}</style>

      {canAnnotate && (
        <>
          <button
            onClick={(e) => {
              e.stopPropagation();
              onHighlight();
            }}
            className="context-menu-btn d-flex align-items-center gap-2 px-3 py-2 border-0 bg-transparent"
            style={{
              borderRadius: '6px',
              fontSize: '0.875rem',
              fontWeight: '500',
              color: '#495057',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <Highlighter size={16} />
            <span>Highlight</span>
          </button>

          <button
            onClick={(e) => {
              e.stopPropagation();
              onNote();
            }}
            className="context-menu-btn d-flex align-items-center gap-2 px-3 py-2 border-0 bg-transparent"
            style={{
              borderRadius: '6px',
              fontSize: '0.875rem',
              fontWeight: '500',
              color: '#495057',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <StickyNote size={16} />
            <span>Note</span>
          </button>

          <div
            style={{
              width: '1px',
              background: '#e9ecef',
              margin: '4px 2px',
            }}
          />
        </>
      )}

      <button
        onClick={(e) => {
          e.stopPropagation();
          onAskPaperPal();
        }}
        className="context-menu-btn d-flex align-items-center gap-2 px-3 py-2 border-0 bg-transparent"
        style={{
          borderRadius: '6px',
          fontSize: '0.875rem',
          fontWeight: '500',
          color: '#495057',
          cursor: 'pointer',
          whiteSpace: 'nowrap',
        }}
      >
        <BotMessageSquare size={16} />
        <span>Ask PaperPal</span>
      </button>
    </div>
  );
}
