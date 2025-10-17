import { Highlighter, MessageSquare, Bookmark } from "lucide-react";

interface AnnotationToolbarProps {
  selectedTool: "highlight" | "note" | "append" | null;
  onToolSelect: (tool: "highlight" | "note" | "append" | null) => void;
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
    },
    { id: "note" as const, icon: MessageSquare, label: "Note", color: "blue" },
    { id: "append" as const, icon: Bookmark, label: "Append", color: "green" },
  ];

  return (
    <div className="d-flex gap-2 p-2 border-bottom bg-white">
      {tools.map(({ id, icon: Icon, label, color }) => (
        <button
          key={id}
          onClick={() => onToolSelect(selectedTool === id ? null : id)}
          className={`btn btn-sm d-flex align-items-center gap-2 ${
            selectedTool === id
              ? `btn-${
                  color === "yellow"
                    ? "warning"
                    : color === "blue"
                    ? "primary"
                    : "success"
                }`
              : "btn-outline-secondary"
          }`}
          style={{
            borderWidth: selectedTool === id ? "2px" : "1px",
          }}
        >
          <Icon size={16} />
          <span>{label}</span>
        </button>
      ))}
      {selectedTool && (
        <span className="ms-3 text-muted small align-self-center">
          Select text to {selectedTool}
        </span>
      )}
    </div>
  );
}
