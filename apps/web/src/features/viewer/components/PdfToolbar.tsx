import type { RefObject } from "react";
import type { ToolType } from "../types/annotations";
import {
  MessageSquare,
  Highlighter,
  Pencil,
  Eraser,
  ChevronDown,
  Minus,
  Plus,
  MessageCircle,
  BotMessageSquare,
  FileDown,
} from "lucide-react";

interface PdfToolbarProps {
  slots: {
    CurrentPageInput: any;
    Download: any;
    EnterFullScreen: any;
    GoToNextPage: any;
    GoToPreviousPage: any;
    NumberOfPages: any;
    Print: any;
    ShowSearchPopover: any;
    Zoom: any;
    ZoomIn: any;
    ZoomOut: any;
  };
  selectedTool: ToolType | null;
  setSelectedTool: (tool: ToolType | null) => void;
  showDrawingPicker: boolean;
  setShowDrawingPicker: (show: boolean) => void;
  drawButtonRef: RefObject<HTMLButtonElement | null>;
  canAnnotate?: boolean;
  isChatOpen?: boolean;
  onChatToggle?: () => void;
  isAIOpen?: boolean;
  onAIToggle?: () => void;
  onExport?: () => void;
  exportButtonRef?: RefObject<HTMLButtonElement | null>;
  hasActiveExport?: boolean;
  showExportProgress?: boolean;
  onToggleExportProgress?: (e: React.MouseEvent) => void;
}

export function PdfToolbar({
  slots,
  selectedTool,
  setSelectedTool,
  showDrawingPicker,
  setShowDrawingPicker,
  drawButtonRef,
  canAnnotate = true,
  isChatOpen = false,
  onChatToggle,
  isAIOpen = false,
  onAIToggle,
  onExport,
  exportButtonRef,
  hasActiveExport = false,
  showExportProgress = false,
  onToggleExportProgress,
}: PdfToolbarProps) {
  const {
    CurrentPageInput,
    Download,
    EnterFullScreen,
    GoToNextPage,
    GoToPreviousPage,
    NumberOfPages,
    Print,
    ShowSearchPopover,
    Zoom,
    ZoomIn,
    ZoomOut,
  } = slots;

  const annotationTools = [
    { id: "highlight" as const, Icon: Highlighter, label: "Highlight" },
    { id: "note" as const, Icon: MessageSquare, label: "Note" },
    { id: "draw" as const, Icon: Pencil, label: "Draw" },
    { id: "eraser" as const, Icon: Eraser, label: "Eraser" },
  ];

  // Helper: trigger the underlying viewer zoom buttons (even if hidden)
  const triggerZoomButton = (ariaLabel: string) => {
    const btn = document.querySelector<HTMLButtonElement>(
      `button[aria-label="${ariaLabel}"]`
    );
    btn?.click();
  };

  return (
    <div
      className="d-flex align-items-center w-100 bg-light border-bottom px-2 py-1 sk-pdf-toolbar"
      style={{ minHeight: "40px" }}
    >
      {/* Search (desktop only) */}
      <div className="d-none d-md-block" style={{ padding: "0px 2px" }}>
        <ShowSearchPopover />
      </div>

      {/* Page navigation (both desktop + mobile) */}
      <div
        className="d-flex align-items-center gap-1 sk-page-nav"
        style={{ marginLeft: "8px" }}
      >
        <div style={{ padding: "0px 2px" }}>
          <GoToPreviousPage />
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          <div style={{ width: "3rem" }}>
            <CurrentPageInput />
          </div>
          <span style={{ color: "#666", fontSize: "13px" }}>/</span>
          <div style={{ minWidth: "24px", textAlign: "center" }}>
            <NumberOfPages />
          </div>
        </div>
        <div style={{ padding: "0px 2px" }}>
          <GoToNextPage />
        </div>
      </div>

      {/* Annotation Tools (desktop only – mobile uses FAB) */}
      <div
        className="d-none d-md-flex align-items-center gap-2"
        style={{
          borderLeft: "1px solid rgba(0, 0, 0, 0.15)",
          borderRight: "1px solid rgba(0, 0, 0, 0.15)",
          marginLeft: "12px",
          marginRight: "auto",
          paddingLeft: "12px",
          paddingRight: "12px",
          cursor: !canAnnotate ? "not-allowed" : "default",
        }}
      >
        {annotationTools.map(({ id, Icon, label }) => {
          if (id === "draw") {
            return (
              <div
                key={id}
                style={{
                  display: "flex",
                  alignItems: "stretch",
                  gap: "0",
                  height: "32px",
                }}
              >
                <button
                  ref={drawButtonRef}
                  onClick={() =>
                    canAnnotate &&
                    setSelectedTool(selectedTool === id ? null : id)
                  }
                  className={`btn btn-sm ${
                    selectedTool === id ? "btn-primary" : "btn-light border-0"
                  }`}
                  title={
                    canAnnotate ? label : "Viewers cannot annotate documents"
                  }
                  disabled={!canAnnotate}
                  style={{
                    padding: "0 10px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "6px 0 0 6px",
                    height: "100%",
                    opacity: !canAnnotate ? 0.5 : 1,
                  }}
                >
                  <Icon size={17} strokeWidth={selectedTool === id ? 2.5 : 2} />
                </button>
                <button
                  onClick={(e) => {
                    if (canAnnotate) {
                      e.stopPropagation();
                      setShowDrawingPicker(!showDrawingPicker);
                    }
                  }}
                  className={`btn btn-sm ${
                    selectedTool === id ? "btn-primary" : "btn-light border-0"
                  }`}
                  title={
                    canAnnotate
                      ? "Drawing options"
                      : "Viewers cannot annotate documents"
                  }
                  disabled={!canAnnotate}
                  style={{
                    padding: "0 6px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "0 6px 6px 0",
                    borderLeft:
                      selectedTool === id
                        ? "1px solid rgba(255,255,255,0.25)"
                        : "1px solid rgba(0,0,0,0.08)",
                    height: "100%",
                    minWidth: "24px",
                    opacity: !canAnnotate ? 0.5 : 1,
                  }}
                >
                  <ChevronDown size={12} strokeWidth={2.5} />
                </button>
              </div>
            );
          }

          return (
            <button
              key={id}
              onClick={() =>
                canAnnotate && setSelectedTool(selectedTool === id ? null : id)
              }
              className={`btn btn-sm ${
                selectedTool === id ? "btn-primary" : "btn-light border-0"
              }`}
              title={canAnnotate ? label : "Viewers cannot annotate documents"}
              disabled={!canAnnotate}
              style={{
                padding: "0 10px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "6px",
                height: "32px",
                opacity: !canAnnotate ? 0.5 : 1,
              }}
            >
              <Icon size={17} strokeWidth={selectedTool === id ? 2.5 : 2} />
            </button>
          );
        })}
      </div>

      {/* === DESKTOP ZOOM (centered) ============================= */}
      <div
        className="d-none d-md-flex align-items-center gap-1"
        style={{
          position: "absolute",
          left: "50%",
          transform: "translateX(-50%)",
        }}
      >
        <div style={{ padding: "0px 2px" }}>
          <ZoomOut />
        </div>
        <div style={{ padding: "0px 2px" }}>
          <Zoom />
        </div>
        <div style={{ padding: "0px 2px" }}>
          <ZoomIn />
        </div>
      </div>

      {/* === MOBILE ZOOM (clean layout, no nested buttons) ======== */}
      <div className="d-flex d-md-none align-items-center gap-1 ms-auto sk-mobile-zoom-group">
        <button
          type="button"
          className="btn btn-sm btn-light border-0 sk-mobile-zoom-btn"
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => triggerZoomButton("Zoom out")}
        >
          <Minus size={16} />
        </button>

        <div
          className="sk-mobile-zoom-select"
          style={{
            minWidth: 60,
            textAlign: "center",
          }}
        >
          <Zoom />
        </div>

        <button
          type="button"
          className="btn btn-sm btn-light border-0 sk-mobile-zoom-btn"
          style={{
            width: 32,
            height: 32,
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => triggerZoomButton("Zoom in")}
        >
          <Plus size={16} />
        </button>
      </div>

      {/* Desktop-only utility buttons on the far right */}
      {onAIToggle && (
        <button
          onClick={onAIToggle}
          className={`btn btn-sm d-none d-md-flex align-items-center gap-2 ${
            isAIOpen ? "" : "border-0"
          }`}
          title="PaperPal AI Assistant"
          style={{
            padding: "0 12px",
            borderRadius: "8px",
            height: "34px",
            marginLeft: "auto",
            marginRight: "8px",
            background: isAIOpen
              ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
              : '#f8f9fa',
            color: isAIOpen ? 'white' : '#495057',
            border: 'none',
            boxShadow: isAIOpen ? '0 2px 8px rgba(102, 126, 234, 0.3)' : 'none',
            fontWeight: '500',
            fontSize: '0.875rem',
            transition: 'all 0.2s',
          }}
        >
          <BotMessageSquare size={18} strokeWidth={2.5} />
          <span>PaperPal</span>
        </button>
      )}
      {onChatToggle && (
        <button
          onClick={onChatToggle}
          className={`btn btn-sm d-none d-md-flex align-items-center gap-2 ${
            isChatOpen ? "" : "border-0"
          }`}
          title="Chat with collaborators"
          style={{
            padding: "0 12px",
            borderRadius: "8px",
            height: "34px",
            marginLeft: onAIToggle ? "0" : "auto",
            marginRight: "8px",
            background: isChatOpen
              ? 'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)'
              : '#f8f9fa',
            color: isChatOpen ? 'white' : '#495057',
            border: 'none',
            boxShadow: isChatOpen ? '0 2px 8px rgba(79, 172, 254, 0.3)' : 'none',
            fontWeight: '500',
            fontSize: '0.875rem',
            transition: 'all 0.2s',
          }}
        >
          <MessageCircle size={18} strokeWidth={2.5} />
          <span>Chat</span>
        </button>
      )}
      {onExport && (
        <div className="d-none d-md-flex align-items-center position-relative">
          <button
            onClick={onExport}
            className="btn btn-sm d-flex align-items-center justify-content-center border-0"
            title="Export PDF with annotations"
            style={{
              width: "36px",
              height: "36px",
              borderRadius: "10px",
              marginLeft: (onChatToggle || onAIToggle) ? "8px" : "auto",
              marginRight: hasActiveExport ? "6px" : "8px",
              background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
              color: 'white',
              transition: 'all 0.2s',
              boxShadow: '0 2px 8px rgba(102, 126, 234, 0.3)',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = 'translateY(-2px)';
              e.currentTarget.style.boxShadow = '0 4px 12px rgba(102, 126, 234, 0.4)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = 'translateY(0)';
              e.currentTarget.style.boxShadow = '0 2px 8px rgba(102, 126, 234, 0.3)';
            }}
          >
            <FileDown size={18} strokeWidth={2.5} />
          </button>
          {hasActiveExport && onToggleExportProgress && (
            <div style={{ position: 'relative', marginRight: '8px' }}>
              <button
                ref={exportButtonRef}
                onClick={onToggleExportProgress}
                className="btn btn-sm border-0 d-flex align-items-center justify-content-center"
                title={showExportProgress ? "Hide export progress" : "Show export progress"}
                style={{
                  width: "36px",
                  height: "36px",
                  borderRadius: "10px",
                  background: showExportProgress
                    ? 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)'
                    : 'rgba(102, 126, 234, 0.1)',
                  color: showExportProgress ? 'white' : '#667eea',
                  transition: 'all 0.2s',
                  boxShadow: showExportProgress ? '0 2px 8px rgba(102, 126, 234, 0.3)' : 'none',
                }}
                onMouseEnter={(e) => {
                  if (!showExportProgress) {
                    e.currentTarget.style.background = 'rgba(102, 126, 234, 0.15)';
                  }
                }}
                onMouseLeave={(e) => {
                  if (!showExportProgress) {
                    e.currentTarget.style.background = 'rgba(102, 126, 234, 0.1)';
                  }
                }}
              >
                <ChevronDown
                  size={16}
                  strokeWidth={2.5}
                  style={{
                    transform: showExportProgress ? 'rotate(180deg)' : 'rotate(0deg)',
                    transition: 'transform 0.2s',
                  }}
                />
              </button>
              <div
                style={{
                  position: 'absolute',
                  top: '-4px',
                  right: '-4px',
                  minWidth: '18px',
                  height: '18px',
                  borderRadius: '9px',
                  background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
                  color: 'white',
                  fontSize: '0.625rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 5px',
                  border: '2px solid white',
                  boxShadow: '0 2px 6px rgba(102, 126, 234, 0.4)',
                  pointerEvents: 'none',
                }}
              >
                1
              </div>
            </div>
          )}
        </div>
      )}
      <div
        className="d-none d-md-block"
        style={{
          padding: "0px 2px",
          marginLeft: onExport ? "0" : (onChatToggle || onAIToggle) ? "0" : "auto",
          marginRight: "8px",
        }}
      >
        <EnterFullScreen />
      </div>
      <div className="d-none d-md-block" style={{ padding: "0px 2px" }}>
        <Download />
      </div>
      <div className="d-none d-md-block" style={{ padding: "0px 2px" }}>
        <Print />
      </div>
    </div>
  );
}
