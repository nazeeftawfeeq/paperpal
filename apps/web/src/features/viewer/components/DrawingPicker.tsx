import { useEffect, useRef } from "react";

interface DrawingPickerProps {
  color: string;
  thickness: number;
  onColorChange: (color: string) => void;
  onThicknessChange: (thickness: number) => void;
  onClose: () => void;
  anchorEl: HTMLElement | null;
}

export function DrawingPicker({
  color,
  thickness,
  onColorChange,
  onThicknessChange,
  onClose,
  anchorEl,
}: DrawingPickerProps) {
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(event.target as Node) &&
        anchorEl &&
        !anchorEl.contains(event.target as Node)
      ) {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose, anchorEl]);

  if (!anchorEl) return null;

  const rect = anchorEl.getBoundingClientRect();

  return (
    <div
      ref={pickerRef}
      style={{
        position: "fixed",
        top: `${rect.bottom + 8}px`,
        left: `${rect.left}px`,
        backgroundColor: "white",
        border: "1px solid rgba(0, 0, 0, 0.15)",
        borderRadius: "8px",
        padding: "16px",
        boxShadow: "0 4px 12px rgba(0, 0, 0, 0.15)",
        zIndex: 10000,
        minWidth: "280px",
      }}
    >
      {/* Color Picker */}
      <div style={{ marginBottom: "16px" }}>
        <label
          style={{
            display: "block",
            fontSize: "13px",
            fontWeight: 600,
            color: "#333",
            marginBottom: "8px",
          }}
        >
          Color
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <input
            type="color"
            value={color}
            onChange={(e) => onColorChange(e.target.value)}
            style={{
              width: "48px",
              height: "48px",
              border: "2px solid rgba(0, 0, 0, 0.1)",
              borderRadius: "8px",
              cursor: "pointer",
              padding: "4px",
            }}
          />
          <div style={{ flex: 1 }}>
            <div
              style={{
                fontSize: "12px",
                color: "#666",
                marginBottom: "4px",
              }}
            >
              Selected: {color.toUpperCase()}
            </div>
            <div
              style={{
                height: "32px",
                backgroundColor: color,
                borderRadius: "4px",
                border: "1px solid rgba(0, 0, 0, 0.1)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Thickness Slider */}
      <div>
        <label
          style={{
            display: "block",
            fontSize: "13px",
            fontWeight: 600,
            color: "#333",
            marginBottom: "8px",
          }}
        >
          Thickness: {thickness}px
        </label>
        <input
          type="range"
          min="1"
          max="12"
          value={thickness}
          onChange={(e) => onThicknessChange(Number(e.target.value))}
          style={{
            width: "100%",
            height: "6px",
            borderRadius: "3px",
            outline: "none",
            cursor: "pointer",
          }}
        />
        {/* Preview */}
        <div
          style={{
            marginTop: "12px",
            padding: "12px",
            backgroundColor: "#f8f9fa",
            borderRadius: "4px",
            textAlign: "center",
          }}
        >
          <div
            style={{
              height: `${thickness}px`,
              backgroundColor: color,
              borderRadius: `${thickness / 2}px`,
              margin: "0 auto",
              maxWidth: "200px",
            }}
          />
        </div>
      </div>
    </div>
  );
}
