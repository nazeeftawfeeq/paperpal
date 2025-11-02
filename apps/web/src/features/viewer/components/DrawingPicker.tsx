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

  // Add custom styles for color picker
  const styleEl = document.getElementById("color-picker-styles");
  if (!styleEl) {
    const style = document.createElement("style");
    style.id = "color-picker-styles";
    style.textContent = `
      .custom-color-picker::-webkit-color-swatch-wrapper {
        padding: 0;
        border-radius: 8px;
      }
      .custom-color-picker::-webkit-color-swatch {
        border: none;
        border-radius: 8px;
      }
      .custom-color-picker::-moz-color-swatch {
        border: none;
        border-radius: 8px;
      }
    `;
    document.head.appendChild(style);
  }

  return (
    <div
      ref={pickerRef}
      style={{
        position: "fixed",
        top: `${rect.bottom + 4}px`,
        left: `${rect.left}px`,
        backgroundColor: "white",
        border: "1px solid rgba(0, 0, 0, 0.08)",
        borderRadius: "12px",
        padding: "20px",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.08)",
        zIndex: 10000,
        minWidth: "300px",
      }}
    >
      {/* Color Picker */}
      <div style={{ marginBottom: "20px" }}>
        <label
          style={{
            display: "block",
            fontSize: "12px",
            fontWeight: 600,
            color: "#555",
            marginBottom: "10px",
            letterSpacing: "0.3px",
            textTransform: "uppercase",
          }}
        >
          Color
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
          <input
            type="color"
            value={color}
            onChange={(e) => onColorChange(e.target.value)}
            className="custom-color-picker"
            style={{
              width: "56px",
              height: "56px",
              border: "none",
              borderRadius: "12px",
              cursor: "pointer",
              padding: "0",
              transition: "all 0.2s ease",
              boxShadow: "0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.04)",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.boxShadow = "0 4px 12px rgba(0, 0, 0, 0.12), 0 0 0 1px rgba(0, 0, 0, 0.08)";
              e.currentTarget.style.transform = "scale(1.05)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.boxShadow = "0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.04)";
              e.currentTarget.style.transform = "scale(1)";
            }}
          />
          <div style={{ flex: 1 }}>
            <div
              style={{
                fontSize: "11px",
                color: "#888",
                marginBottom: "6px",
                fontWeight: 500,
              }}
            >
              {color.toUpperCase()}
            </div>
            <div
              style={{
                height: "40px",
                backgroundColor: color,
                borderRadius: "6px",
                border: "1px solid rgba(0, 0, 0, 0.06)",
                boxShadow: "inset 0 1px 2px rgba(0, 0, 0, 0.05)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Thickness Slider */}
      <div>
        <label
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            fontSize: "12px",
            fontWeight: 600,
            color: "#555",
            marginBottom: "10px",
            letterSpacing: "0.3px",
            textTransform: "uppercase",
          }}
        >
          <span>Thickness</span>
          <span
            style={{
              fontSize: "13px",
              fontWeight: 700,
              color: "#333",
              backgroundColor: "#f0f0f0",
              padding: "2px 8px",
              borderRadius: "4px",
            }}
          >
            {thickness}px
          </span>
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
            WebkitAppearance: "none",
            appearance: "none",
            background: "linear-gradient(to right, #e0e0e0 0%, #e0e0e0 100%)",
          }}
        />
        {/* Preview */}
        <div
          style={{
            marginTop: "16px",
            padding: "16px",
            backgroundColor: "#f8f9fa",
            borderRadius: "8px",
            textAlign: "center",
            border: "1px solid rgba(0, 0, 0, 0.04)",
          }}
        >
          <div
            style={{
              height: `${thickness}px`,
              backgroundColor: color,
              borderRadius: `${thickness / 2}px`,
              margin: "0 auto",
              maxWidth: "220px",
              boxShadow: "0 1px 3px rgba(0, 0, 0, 0.1)",
            }}
          />
        </div>
      </div>
    </div>
  );
}
