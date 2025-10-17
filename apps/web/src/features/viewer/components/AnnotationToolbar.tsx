import {
  Highlighter,
  MessageSquare,
  Bookmark,
  Pencil,
  Eraser,
} from "lucide-react";
import type { ToolType } from "../types/annotations";

interface AnnotationToolbarProps {
  selectedTool: ToolType;
  onToolSelect: (tool: ToolType) => void;
}

export function AnnotationToolbar({
  selectedTool,
  onToolSelect,
}: AnnotationToolbarProps) {
  const tools = [
    {
      id: "highlight" as const,
      icon: Highlighter,
      label: "Highlight",
      color: "yellow",
      disabled: false,
    },
    {
      id: "note" as const,
      icon: MessageSquare,
      label: "Note",
      color: "blue",
      disabled: false,
    },
    {
      id: "draw" as const,
      icon: Pencil,
      label: "Draw",
      color: "purple",
      disabled: false,
    },
    {
      id: "eraser" as const,
      icon: Eraser,
      label: "Eraser",
      color: "danger",
      disabled: false,
    },
    {
      id: "append" as const,
      icon: Bookmark,
      label: "Append",
      color: "green",
      disabled: true,
    },
  ];

  const handleToolClick = (toolId: (typeof tools)[number]["id"]) => {
    if (toolId === "append") return; // Disabled
    onToolSelect(selectedTool === toolId ? null : toolId);
  };

  return (
    <div className="d-flex gap-2 p-2 border-bottom bg-white">
      {tools.map(({ id, icon: Icon, label, color, disabled }) => (
        <button
          key={id}
          onClick={() => handleToolClick(id)}
          disabled={disabled}
          className={`btn btn-sm d-flex align-items-center gap-2 ${
            disabled
              ? "btn-outline-secondary opacity-50"
              : selectedTool === id
              ? `btn-${
                  color === "yellow"
                    ? "warning"
                    : color === "blue"
                    ? "primary"
                    : color === "purple"
                    ? "info"
                    : color === "danger"
                    ? "danger"
                    : "success"
                }`
              : "btn-outline-secondary"
          }`}
          style={{
            borderWidth: selectedTool === id ? "2px" : "1px",
            cursor: disabled ? "not-allowed" : "pointer",
          }}
        >
          <Icon size={16} />
          <span>{label}</span>
        </button>
      ))}
      {selectedTool && selectedTool !== "eraser" && (
        <span className="ms-3 text-muted small align-self-center">
          {selectedTool === "draw"
            ? "Click and drag to draw"
            : `Select text to ${selectedTool}`}
        </span>
      )}
      {selectedTool === "eraser" && (
        <span className="ms-3 text-muted small align-self-center">
          Click on annotations to remove them
        </span>
      )}
    </div>
  );
}
