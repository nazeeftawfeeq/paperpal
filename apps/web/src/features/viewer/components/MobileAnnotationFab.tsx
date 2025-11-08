import { useState } from "react";
import type { ToolType } from "../types/annotations";
import { MessageSquare, X, Check, SquarePen } from "lucide-react";
// Import the shared tools array from AnnotationToolbar.tsx (you must apply the change in step 2 first)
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
    // Show the icon of the actively selected tool
    FabIconComponent =
      AnnotationTools.find((t) => t.id === selectedTool)?.icon || MessageSquare;
  }
  // If open, show X, otherwise show the current tool icon or default MessageSquare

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
            bottom: 68, // Positions the menu above the FAB
            right: 0,
            width: "auto",
            minWidth: 150,
            transformOrigin: "bottom right",
          }}
        >
          <div className="d-flex flex-column gap-1">
            {AnnotationTools.map(({ id, icon: Icon, label }) => {
              const isActive = selectedTool === id;
              return (
                <button
                  key={id}
                  onClick={() => {
                    setSelectedTool(isActive ? null : id);
                    // Close menu always on tool selection/deselection
                    setIsOpen(false);
                  }}
                  // Menu-style button for vertical layout
                  className={`btn btn-sm text-start w-100 d-flex align-items-center gap-2 ${
                    isActive ? "btn-primary" : "btn-light border"
                  }`}
                  style={{
                    fontSize: "0.85rem",
                    padding: "0.3rem 0.5rem",
                  }}
                >
                  <Icon size={16} />
                  <span>{label}</span>
                  {/* Visual indicator for active tool */}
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
          selectedTool ? "btn-warning text-dark" : "btn-primary" // Use warning/yellow for an actively selected tool
        }`}
        onClick={() => setIsOpen(!isOpen)}
        style={{
          width: 56, // Larger for touch target
          height: 56,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          boxShadow: "0 4px 12px rgba(0,0,0,0.2) !important",
        }}
        title={isOpen ? "Close tools" : "Open annotation tools"}
      >
        {/* Always show X if open, otherwise show tool icon */}
        {isOpen ? <X size={28} /> : <FabIconComponent size={28} />}
      </button>
    </div>
  );
}
