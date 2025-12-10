import { MessageSquare, BotMessageSquare, Download, Quote, SquarePen, Highlighter, MessageCircle, Pencil, Eraser } from 'lucide-react';
import type { ToolType } from '../types/annotations';

interface MobileBottomNavProps {
  onChatClick: () => void;
  onAIClick: () => void;
  onExportClick: () => void;
  onCiteClick: () => void;
  onAnnotateClick: () => void;
  isChatActive: boolean;
  isAIActive: boolean;
  hasActiveExport: boolean;
  isVisible: boolean;
  selectedTool: ToolType | null;
  onDeselectTool: () => void;
}

export function MobileBottomNav({
  onChatClick,
  onAIClick,
  onExportClick,
  onCiteClick,
  onAnnotateClick,
  isChatActive,
  isAIActive,
  hasActiveExport,
  isVisible,
  selectedTool,
  onDeselectTool,
}: MobileBottomNavProps) {
  // Get the icon for the active annotation tool
  const getAnnotationIcon = () => {
    if (!selectedTool) return SquarePen;

    const toolIcons = {
      highlight: Highlighter,
      note: MessageCircle,
      draw: Pencil,
      eraser: Eraser,
    } as const;

    return toolIcons[selectedTool as keyof typeof toolIcons] || SquarePen;
  };

  const AnnotationIcon = getAnnotationIcon();
  const isAnnotationActive = !!selectedTool;

  const navItems = [
    {
      icon: MessageSquare,
      label: 'Chat',
      onClick: onChatClick,
      isActive: isChatActive,
      badge: false,
    },
    {
      icon: BotMessageSquare,
      label: 'AI',
      onClick: onAIClick,
      isActive: isAIActive,
      badge: false,
    },
    {
      icon: AnnotationIcon,
      label: selectedTool ? selectedTool.charAt(0).toUpperCase() + selectedTool.slice(1) : 'Annotate',
      onClick: isAnnotationActive ? onDeselectTool : onAnnotateClick,
      isActive: isAnnotationActive,
      badge: false,
    },
    {
      icon: Download,
      label: 'Export',
      onClick: onExportClick,
      isActive: false,
      badge: hasActiveExport,
    },
    {
      icon: Quote,
      label: 'Cite',
      onClick: onCiteClick,
      isActive: false,
      badge: false,
    },
  ];

  return (
    <div
      className="position-fixed d-md-none"
      style={{
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: '#ffffff',
        borderTop: '1px solid #e5e7eb',
        boxShadow: '0 -4px 12px rgba(0, 0, 0, 0.08)',
        zIndex: 1040,
        paddingBottom: 'env(safe-area-inset-bottom)',
        transform: isVisible ? 'translateY(0)' : 'translateY(calc(100% + env(safe-area-inset-bottom)))',
        transition: 'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
      }}
    >
      <div className="d-flex justify-content-around align-items-center" style={{ padding: '8px 0' }}>
        {navItems.map(({ icon: Icon, label, onClick, isActive, badge }) => (
          <button
            key={label}
            type="button"
            className="btn d-flex flex-column align-items-center justify-content-center position-relative"
            onClick={onClick}
            style={{
              flex: 1,
              border: 'none',
              background: 'transparent',
              padding: '8px 4px',
              minWidth: '44px',
              minHeight: '44px',
              color: isActive ? '#0d6efd' : '#6b7280',
              transition: 'color 0.2s ease',
            }}
            aria-label={label}
          >
            {/* Badge indicator */}
            {badge && (
              <div
                style={{
                  position: 'absolute',
                  top: '6px',
                  right: 'calc(50% - 16px)',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  backgroundColor: '#ef4444',
                  border: '2px solid #ffffff',
                }}
              />
            )}

            {/* Icon */}
            <Icon
              size={22}
              strokeWidth={isActive ? 2.5 : 2}
              style={{
                marginBottom: '2px',
              }}
            />

            {/* Label */}
            <span
              style={{
                fontSize: '0.65rem',
                fontWeight: isActive ? '600' : '500',
                marginTop: '2px',
                lineHeight: 1,
              }}
            >
              {label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
