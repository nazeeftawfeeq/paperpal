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
  Sparkles,
  Download,
  BookText,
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

  // Standardized icon styling
  const ICON_SIZE = 18;
  const ICON_STROKE = 2;
  const ICON_STROKE_ACTIVE = 2.5;
  const BUTTON_HEIGHT = 34;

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
      style={{
        minHeight: "40px",
        position: "relative",
      }}
    >
      {/* Left section: Search + Page Nav + Annotation Tools */}
      <div className="d-flex align-items-center">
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
          borderLeft: "1px solid rgba(0, 0, 0, 0.1)",
          borderRight: "1px solid rgba(0, 0, 0, 0.1)",
          marginLeft: "16px",
          paddingLeft: "16px",
          paddingRight: "16px",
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
                  height: `${BUTTON_HEIGHT}px`,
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
                    padding: "0 12px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "6px 0 0 6px",
                    height: "100%",
                    opacity: !canAnnotate ? 0.5 : 1,
                  }}
                >
                  <Icon
                    size={ICON_SIZE}
                    strokeWidth={selectedTool === id ? ICON_STROKE_ACTIVE : ICON_STROKE}
                    style={{
                      color: drawingColor,
                      filter: selectedTool === id ? "drop-shadow(0 0 1px rgba(255,255,255,0.8)) drop-shadow(0 0 1px rgba(255,255,255,0.8))" : "none",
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
                    padding: "0 8px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "0 6px 6px 0",
                    borderLeft:
                      selectedTool === id
                        ? "1px solid rgba(255,255,255,0.25)"
                        : "1px solid rgba(0,0,0,0.08)",
                    height: "100%",
                    minWidth: "28px",
                    opacity: !canAnnotate ? 0.5 : 1,
                  }}
                >
                  <ChevronDown
                    size={14}
                    strokeWidth={selectedTool === id ? ICON_STROKE_ACTIVE : ICON_STROKE}
                    style={{
                      color: drawingColor,
                      filter: selectedTool === id ? "drop-shadow(0 0 1px rgba(255,255,255,0.8)) drop-shadow(0 0 1px rgba(255,255,255,0.8))" : "none",
                    }}
                  />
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
                padding: "0 12px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "6px",
                height: `${BUTTON_HEIGHT}px`,
                opacity: !canAnnotate ? 0.5 : 1,
              }}
            >
              <Icon
                size={ICON_SIZE}
                strokeWidth={selectedTool === id ? ICON_STROKE_ACTIVE : ICON_STROKE}
              />
            </button>
          );
        })}
      </div>
      </div>

      {/* Center section: Zoom (centered to viewport on large screens, normal flow on smaller) */}
      <div
        className="d-none d-md-flex align-items-center gap-1"
        style={{
          position: window.innerWidth >= 1536 ? "absolute" : "relative",
          left: window.innerWidth >= 1536 ? "50%" : "auto",
          transform: window.innerWidth >= 1536 ? "translateX(-50%)" : "none",
          top: window.innerWidth >= 1536 ? 0 : "auto",
          bottom: window.innerWidth >= 1536 ? 0 : "auto",
          marginLeft: window.innerWidth >= 1536 ? 0 : "16px",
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
            width: BUTTON_HEIGHT,
            height: BUTTON_HEIGHT,
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => triggerZoomButton("Zoom out")}
        >
          <Minus size={ICON_SIZE} strokeWidth={ICON_STROKE} />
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
            width: BUTTON_HEIGHT,
            height: BUTTON_HEIGHT,
            borderRadius: 8,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
          onClick={() => triggerZoomButton("Zoom in")}
        >
          <Plus size={ICON_SIZE} strokeWidth={ICON_STROKE} />
        </button>
      </div>

      {/* Right section: Utility Tools */}
      <div className="d-none d-md-flex align-items-center" style={{ marginLeft: "auto" }}>
        <div
          className="d-flex align-items-center gap-2"
          style={{
            borderLeft: "1px solid rgba(0, 0, 0, 0.1)",
            paddingLeft: "16px",
          }}
        >
        {onAIToggle && (
          <button
            onClick={onAIToggle}
            className={`btn btn-sm ${
              isAIOpen ? "btn-primary" : "btn-light border-0"
            }`}
            title="PaperPal AI Assistant"
            style={{
              padding: "0 12px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "6px",
              height: `${BUTTON_HEIGHT}px`,
              background: isAIOpen ? '#7c3aed' : undefined,
              borderColor: isAIOpen ? '#7c3aed' : undefined,
            }}
          >
            <Sparkles
              size={ICON_SIZE}
              strokeWidth={isAIOpen ? ICON_STROKE_ACTIVE : ICON_STROKE}
            />
          </button>
        )}
        {onChatToggle && (
          <button
            onClick={onChatToggle}
            className={`btn btn-sm ${
              isChatOpen ? "btn-primary" : "btn-light border-0"
            }`}
            title="Chat with collaborators"
            style={{
              padding: "0 12px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "6px",
              height: `${BUTTON_HEIGHT}px`,
              background: isChatOpen ? '#0ea5e9' : undefined,
              borderColor: isChatOpen ? '#0ea5e9' : undefined,
            }}
          >
            <MessageCircle
              size={ICON_SIZE}
              strokeWidth={isChatOpen ? ICON_STROKE_ACTIVE : ICON_STROKE}
            />
          </button>
        )}
        {onOpenCitations && (
          <button
            onClick={onOpenCitations}
            className="btn btn-sm btn-light border-0"
            title="Generate citation"
            style={{
              padding: "0 12px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "6px",
              height: `${BUTTON_HEIGHT}px`,
            }}
          >
            <BookText size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>
        )}
        {onExport && !hasActiveExport && (
          <button
            onClick={onExport}
            className="btn btn-sm btn-light border-0"
            title="Export PDF with annotations"
            style={{
              padding: "0 12px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "6px",
              height: `${BUTTON_HEIGHT}px`,
            }}
          >
            <Download size={ICON_SIZE} strokeWidth={ICON_STROKE} />
          </button>
        )}
        {onExport && hasActiveExport && onToggleExportProgress && (
          <div
            style={{
              display: "flex",
              alignItems: "stretch",
              gap: "0",
              height: `${BUTTON_HEIGHT}px`,
              position: "relative",
            }}
          >
            <button
              onClick={onExport}
              className="btn btn-sm btn-light border-0"
              title="Export PDF with annotations"
              style={{
                padding: "0 12px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "6px 0 0 6px",
                height: "100%",
              }}
            >
              <Download size={ICON_SIZE} strokeWidth={ICON_STROKE} />
            </button>
            <button
              ref={exportButtonRef}
              onClick={onToggleExportProgress}
              className="btn btn-sm btn-light border-0"
              title={showExportProgress ? "Hide export progress" : "Show export progress"}
              style={{
                padding: "0 8px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "0 6px 6px 0",
                borderLeft: "1px solid rgba(0,0,0,0.08)",
                height: "100%",
                minWidth: "28px",
              }}
            >
              <ChevronDown
                size={14}
                strokeWidth={ICON_STROKE}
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
        )}
        </div>
      </div>
    </div>
  );
}
