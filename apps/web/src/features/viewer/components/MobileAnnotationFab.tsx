import { useState } from "react";
import type { ToolType } from "../types/annotations";
import {
  MessageSquare,
  X,
  Check,
  SquarePen,
  SlidersHorizontal,
} from "lucide-react";
import { AnnotationTools } from "./AnnotationToolbar";

interface MobileAnnotationFabProps {
  selectedTool: ToolType | null;
  setSelectedTool: (tool: ToolType | null) => void;
  canAnnotate: boolean;
  onOpenDrawingPicker: () => void;
  hasPendingSelection: boolean;
  onConfirmSelection: () => void;
}

/**
 * Floating Action Button for Annotation Tools (Mobile-only)
 */
export function MobileAnnotationFab({
  selectedTool,
  setSelectedTool,
  canAnnotate,
  onOpenDrawingPicker,
  hasPendingSelection,
  onConfirmSelection,
}: MobileAnnotationFabProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (!canAnnotate) return null;

  // Determine the icon for the FAB itself
  let FabIconComponent = SquarePen;
  if (selectedTool) {
    FabIconComponent =
      AnnotationTools.find((t) => t.id === selectedTool)?.icon || MessageSquare;
  }

  const handleFabClick = () => {
    // If a tool is selected and menu is closed, first tap clears selection
    if (!isOpen && selectedTool) {
      setSelectedTool(null);
      return;
    }
    setIsOpen((prev) => !prev);
  };

  return (
    // Only visible on small screens (d-md-none)
    <div
      className="position-fixed d-md-none"
      style={{
        bottom: "calc(20px + env(safe-area-inset-bottom))",
        right: 20,
        zIndex: 1030
      }}
    >
      {/* ✅ Confirm button for mobile text selection */}
      {hasPendingSelection &&
        (selectedTool === "highlight" || selectedTool === "note") && (
          <button
            type="button"
            className="btn btn-success rounded-circle shadow"
            style={{
              position: "absolute",
              right: 68, // a bit to the left of main FAB
              bottom: 4,
              width: 44,
              height: 44,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
            onClick={onConfirmSelection}
            title="Apply selection"
          >
            <Check size={22} />
          </button>
        )}

      {/* Tool Buttons Dropdown */}
      {isOpen && (
        <div
          className="position-absolute bg-white border rounded-3 shadow-lg p-2 animate-fadeIn"
          style={{
            bottom: 68,
            right: 0,
            width: "auto",
            minWidth: 150,
            transformOrigin: "bottom right",
          }}
        >
          <div
            className="d-flex align-items-center justify-content-between mb-1"
            style={{ fontSize: "0.75rem", color: "#6c757d" }}
          >
            <span>Annotation tools</span>
            {selectedTool && <span style={{ fontWeight: 500 }}>Active</span>}
          </div>

          <div className="d-flex flex-column gap-1">
            {AnnotationTools.map(({ id, icon: Icon, label }) => {
              const isActive = selectedTool === id;

              // Special layout for DRAW tool: add settings button
              if (id === "draw") {
                return (
                  <div key={id} className="d-flex gap-1">
                    <button
                      onClick={() => {
                        setSelectedTool(isActive ? null : id);
                        setIsOpen(false); // selecting tool closes menu
                      }}
                      className={`btn btn-sm text-start flex-fill d-flex align-items-center gap-2 ${
                        isActive ? "btn-primary text-white" : "btn-light border"
                      }`}
                      style={{
                        fontSize: "0.85rem",
                        padding: "0.3rem 0.5rem",
                        borderRadius: 8,
                      }}
                    >
                      <div
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: "999px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: isActive
                            ? "rgba(255,255,255,0.2)"
                            : "#fff",
                        }}
                      >
                        <Icon size={15} />
                      </div>
                      <span>{label}</span>
                      {isActive && (
                        <div className="ms-auto">
                          <Check size={16} />
                        </div>
                      )}
                    </button>

                    {/* Settings button to open DrawingPicker */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDrawingPicker();
                      }}
                      className="btn btn-sm btn-light border"
                      style={{
                        width: 36,
                        borderRadius: 8,
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                      title="Drawing settings"
                    >
                      <SlidersHorizontal size={16} />
                    </button>
                  </div>
                );
              }

              // Default layout for other tools
              return (
                <button
                  key={id}
                  onClick={() => {
                    setSelectedTool(isActive ? null : id);
                    setIsOpen(false);
                  }}
                  className={`btn btn-sm text-start w-100 d-flex align-items-center gap-2 ${
                    isActive ? "btn-primary text-white" : "btn-light border"
                  }`}
                  style={{
                    fontSize: "0.85rem",
                    padding: "0.3rem 0.5rem",
                    borderRadius: 8,
                  }}
                >
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: "999px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: isActive
                        ? "rgba(255,255,255,0.2)"
                        : "#fff",
                    }}
                  >
                    <Icon size={15} />
                  </div>
                  <span>{label}</span>
                  {isActive && (
                    <div className="ms-auto">
                      <Check size={16} />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* FAB Button */}
      <button
        className={`btn rounded-circle shadow-lg ${
          selectedTool ? "btn-warning text-dark" : "btn-primary"
        }`}
        onClick={handleFabClick}
        style={{
          width: 56,
          height: 56,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 4px 12px rgba(0,0,0,0.2) !important",
        }}
        title={isOpen ? "Close tools" : "Open annotation tools"}
      >
        {isOpen ? <X size={28} /> : <FabIconComponent size={28} />}
      </button>
    </div>
  );
}
