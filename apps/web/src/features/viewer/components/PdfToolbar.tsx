import type { RefObject } from "react";
import type { ToolType } from "../types/annotations";
import {
  MessageSquare,
  Highlighter,
  Pencil,
  Eraser,
  ChevronDown,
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
}

export function PdfToolbar({
  slots,
  selectedTool,
  setSelectedTool,
  showDrawingPicker,
  setShowDrawingPicker,
  drawButtonRef,
  canAnnotate = true,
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
    {
      id: "highlight" as const,
      Icon: Highlighter,
      label: "Highlight",
    },
    {
      id: "note" as const,
      Icon: MessageSquare,
      label: "Note",
    },
    { id: "draw" as const, Icon: Pencil, label: "Draw" },
    { id: "eraser" as const, Icon: Eraser, label: "Eraser" },
  ];

  return (
    <div
      className="d-flex align-items-center w-100 bg-light border-bottom px-2 py-1"
      style={{ minHeight: "40px" }}
    >
      <div className="d-none d-md-block" style={{ padding: "0px 2px" }}>
        <ShowSearchPopover />
      </div>
      <div
        className="d-flex align-items-center gap-1"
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
      {/* Annotation Tools */}
      <div
        className="d-none d-md-flex align-items-center gap-2"
        style={{
          borderLeft: "1px solid rgba(0, 0, 0, 0.15)",
          borderRight: "1px solid rgba(0, 0, 0, 0.15)",
          marginLeft: "12px",
          marginRight: "auto",
          paddingLeft: "12px",
          paddingRight: "12px",
          display: "flex",
          alignItems: "center",
          gap: "8px",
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
                    transition: "all 0.15s ease",
                    minWidth: "32px",
                    borderRadius: "6px 0 0 6px",
                    height: "100%",
                    opacity: !canAnnotate ? 0.5 : 1,
                    cursor: !canAnnotate ? "not-allowed" : "pointer",
                    pointerEvents: "auto",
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
                    transition: "all 0.15s ease",
                    borderRadius: "0 6px 6px 0",
                    borderLeft:
                      selectedTool === id
                        ? "1px solid rgba(255,255,255,0.25)"
                        : "1px solid rgba(0,0,0,0.08)",
                    height: "100%",
                    minWidth: "24px",
                    opacity: !canAnnotate ? 0.5 : 1,
                    cursor: !canAnnotate ? "not-allowed" : "pointer",
                    pointerEvents: "auto",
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
                transition: "all 0.15s ease",
                minWidth: "32px",
                height: "32px",
                borderRadius: "6px",
                opacity: !canAnnotate ? 0.5 : 1,
                cursor: !canAnnotate ? "not-allowed" : "pointer",
                pointerEvents: "auto",
              }}
            >
              <Icon size={17} strokeWidth={selectedTool === id ? 2.5 : 2} />
            </button>
          );
        })}
      </div>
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

      {/* 4b. Zoom Controls (Mobile Flowing) - d-md-none on desktop, flowing on mobile */}
      <div
        className="d-flex d-md-none align-items-center gap-1 ms-auto" // Flowing on mobile, pushed right by ms-auto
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
      <div
        className="d-none d-md-block"
        style={{
          padding: "0px 2px",
          marginLeft: "auto",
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
