import { useState } from "react";
import type { ToolType } from "../types/annotations";
import { MessageSquare, X, Check, SquarePen } from "lucide-react";
import { AnnotationTools } from "./AnnotationToolbar";

interface MobileAnnotationFabProps {
  selectedTool: ToolType | null;
  setSelectedTool: (tool: ToolType | null) => void;
  canAnnotate: boolean;
}

/**
 * Floating Action Button for Annotation Tools (Mobile-only)
 */
export function MobileAnnotationFab({
  selectedTool,
  setSelectedTool,
  canAnnotate,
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
    // ❗ New behavior:
    // If a tool is selected and the menu is closed,
    // first tap on the FAB just clears the selection
    // (no menu open). Second tap (when nothing selected)
    // opens the menu.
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
      style={{ bottom: 20, right: 20, zIndex: 1030 }}
    >
      {/* Tool Buttons Dropdown */}
      {isOpen && (
        <div
          className="position-absolute bg-white border rounded-3 shadow-lg p-2 animate-fadeIn"
          style={{
            bottom: 68, // Above the FAB
            right: 0,
            width: "auto",
            minWidth: 170,
            transformOrigin: "bottom right",
          }}
        >
          {/* Small header for clarity */}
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
              return (
                <button
                  key={id}
                  onClick={() => {
                    setSelectedTool(isActive ? null : id);
                    // Close menu after picking / clearing a tool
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
        title={
          isOpen
            ? "Close tools"
            : selectedTool
            ? "Tap to clear tool, tap again to open tools"
            : "Open annotation tools"
        }
      >
        {/* Always show X if menu open, otherwise active tool icon or default pen */}
        {isOpen ? <X size={28} /> : <FabIconComponent size={28} />}
      </button>
    </div>
  );
}
