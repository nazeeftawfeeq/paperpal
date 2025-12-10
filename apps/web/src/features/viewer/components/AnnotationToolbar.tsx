import { Highlighter, MessageSquare, Pencil, Eraser } from "lucide-react";
import type { ToolType } from "../types/annotations";

interface AnnotationToolbarProps {
  selectedTool: ToolType;
  onToolSelect: (tool: ToolType) => void;
}

const tools = [
  // ... (Your existing tools array structure)
  {
    id: "highlight" as const,
    icon: Highlighter,
    label: "Highlight",
    hint: "Select text to highlight",
  },
  {
    id: "note" as const,
    icon: MessageSquare,
    label: "Note",
    hint: "Select text to add a note",
  },
  {
    id: "draw" as const,
    icon: Pencil,
    label: "Draw",
    hint: "Click and drag to draw",
  },
  {
    id: "eraser" as const,
    icon: Eraser,
    label: "Eraser",
    hint: "Click annotations to remove",
  },
];

export const AnnotationTools = tools;

export function AnnotationToolbar({
  selectedTool,
  onToolSelect,
}: AnnotationToolbarProps) {
  const tools = [
    {
      id: "highlight" as const,
      icon: Highlighter,
      label: "Highlight",
      hint: "Select text to highlight",
    },
    {
      id: "note" as const,
      icon: MessageSquare,
      label: "Note",
      hint: "Select text to add a note",
    },
    {
      id: "draw" as const,
      icon: Pencil,
      label: "Draw",
      hint: "Click and drag to draw",
    },
    {
      id: "eraser" as const,
      icon: Eraser,
      label: "Eraser",
      hint: "Click annotations to remove",
    },
  ];

  const handleToolClick = (toolId: (typeof tools)[number]["id"]) => {
    onToolSelect(selectedTool === toolId ? null : toolId);
  };

  return (
    <div className="d-none d-md-flex align-items-center gap-2 px-2 py-1 border-bottom bg-light">
      <div className="d-flex align-items-center gap-1">
        {tools.map(({ id, icon: Icon, label, hint }) => (
          <button
            key={id}
            onClick={() => handleToolClick(id)}
            className={`btn btn-sm d-flex align-items-center gap-1 ${
              selectedTool === id ? "btn-primary" : "btn-light border"
            }`}
            title={hint}
            style={{
              transition: "all 0.15s ease",
              padding: "0.25rem 0.5rem",
              fontSize: "0.8rem",
            }}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      {selectedTool && (
        <>
          <div style={{ width: 1, height: 20, backgroundColor: "#dee2e6" }} />
          <span className="text-muted" style={{ fontSize: "0.75rem" }}>
            {tools.find((t) => t.id === selectedTool)?.hint}
          </span>
        </>
      )}
    </div>
  );
}
