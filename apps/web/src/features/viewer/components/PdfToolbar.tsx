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
  Quote,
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
  drawingColor: string;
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
  onOpenCitations?: () => void;
}

export function PdfToolbar({
  slots,
  selectedTool,
  setSelectedTool,
  showDrawingPicker,
  setShowDrawingPicker,
  drawButtonRef,
  drawingColor,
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
  onOpenCitations,
}: PdfToolbarProps) {
  const {
    CurrentPageInput,
    // Download,
    // EnterFullScreen,
    GoToNextPage,
    GoToPreviousPage,
    NumberOfPages,
    // Print,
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
                    position: "relative",
                  }}
                >
                  <Icon
                    size={17}
                    strokeWidth={selectedTool === id ? 2.5 : 2}
                    style={{
                      color: selectedTool === id ? drawingColor : undefined,
                    }}
                  />
                  {/* Color indicator dot */}
                  <div
                    style={{
                      position: "absolute",
                      bottom: "4px",
                      right: "4px",
                      width: "8px",
                      height: "8px",
                      borderRadius: "50%",
                      backgroundColor: drawingColor,
                      border: selectedTool === id ? "1.5px solid white" : "1.5px solid rgba(0,0,0,0.2)",
                      boxShadow: "0 1px 2px rgba(0,0,0,0.2)",
                    }}
                  />
                </button>
                <button
                  onMouseDown={(e) => {
                    if (canAnnotate) {
                      e.preventDefault();
                      e.stopPropagation();
                      // If dropdown is already open, just close it (don't reopen)
                      if (showDrawingPicker) {
                        setShowDrawingPicker(false);
                      } else {
                        // Auto-select drawing tool if not already selected
                        if (selectedTool !== id) {
                          setSelectedTool(id);
                        }
                        // Open the dropdown
                        setShowDrawingPicker(true);
                      }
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

      {/* === DESKTOP ZOOM (centered with flex) ============================= */}
      <div className="d-none d-md-block flex-grow-1" />
      <div
        className="d-none d-md-flex align-items-center gap-1"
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
      <div className="d-none d-md-block flex-grow-1" />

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
            isAIOpen ? "btn-primary sk-paperpal-active" : "btn-light border-0"
          }`}
          title="PaperPal AI Assistant"
          style={{
            padding: "0 12px",
            borderRadius: "8px",
            height: "34px",
            marginLeft: "auto",
            marginRight: "8px",
            background: isAIOpen ? '#7c3aed' : undefined,
            borderColor: isAIOpen ? '#7c3aed' : undefined,
            fontWeight: '500',
            fontSize: '0.875rem',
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
            isChatOpen ? "btn-primary sk-chat-active" : "btn-light border-0"
          }`}
          title="Chat with collaborators"
          style={{
            padding: "0 12px",
            borderRadius: "8px",
            height: "34px",
            marginLeft: onAIToggle ? "0" : "auto",
            marginRight: "8px",
            background: isChatOpen ? '#0ea5e9' : undefined,
            borderColor: isChatOpen ? '#0ea5e9' : undefined,
            fontWeight: '500',
            fontSize: '0.875rem',
          }}
        >
          <MessageCircle size={18} strokeWidth={2.5} />
          <span>Chat</span>
        </button>
      )}
      {onOpenCitations && (
        <button
          onClick={onOpenCitations}
          className="btn btn-sm btn-light border-0 d-none d-md-flex align-items-center gap-2"
          title="Generate citation"
          style={{
            padding: "0 12px",
            borderRadius: "8px",
            height: "34px",
            marginLeft: (onChatToggle || onAIToggle) ? "0" : "auto",
            marginRight: "8px",
            fontWeight: '500',
            fontSize: '0.875rem',
          }}
        >
          <Quote size={17} strokeWidth={2} />
          <span>Cite</span>
        </button>
      )}
      {onExport && (
        <div
          className="d-none d-md-flex align-items-center position-relative"
          style={{
            marginRight: "8px",
          }}
        >
          {hasActiveExport && onToggleExportProgress ? (
            // Unified button group when there are active exports
            <div
              style={{
                display: "flex",
                alignItems: "stretch",
                gap: "0",
                height: "34px",
                position: "relative",
              }}
            >
              <button
                onClick={onExport}
                className="btn btn-sm btn-light border-0 d-flex align-items-center gap-2"
                title="Export PDF with annotations"
                style={{
                  padding: "0 12px",
                  borderRadius: "8px 0 0 8px",
                  height: "100%",
                  fontWeight: '500',
                  fontSize: '0.875rem',
                }}
              >
                <FileDown size={17} strokeWidth={2} />
                <span>Export</span>
              </button>
              <button
                ref={exportButtonRef}
                onClick={onToggleExportProgress}
                className="btn btn-sm btn-light border-0 d-flex align-items-center justify-content-center"
                title={showExportProgress ? "Hide export progress" : "Show export progress"}
                style={{
                  padding: "0 8px",
                  borderRadius: "0 8px 8px 0",
                  borderLeft: "1px solid rgba(0,0,0,0.08)",
                  height: "100%",
                  minWidth: "32px",
                }}
              >
                <ChevronDown
                  size={14}
                  strokeWidth={2}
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
                  background: '#007bff',
                  color: 'white',
                  fontSize: '0.625rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '0 5px',
                  border: '2px solid white',
                  boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
                  pointerEvents: 'none',
                }}
              >
                1
              </div>
            </div>
          ) : (
            // Single button when no active exports
            <button
              onClick={onExport}
              className="btn btn-sm btn-light border-0 d-flex align-items-center gap-2"
              title="Export PDF with annotations"
              style={{
                padding: "0 12px",
                borderRadius: "8px",
                height: "34px",
                fontWeight: '500',
                fontSize: '0.875rem',
              }}
            >
              <FileDown size={17} strokeWidth={2} />
              <span>Export</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
