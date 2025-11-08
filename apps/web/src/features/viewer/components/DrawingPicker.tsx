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

  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(event.target as Node) &&
        (!anchorEl || !anchorEl.contains(event.target as Node))
      ) {
        onClose();
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [onClose, anchorEl]);

  // On desktop we still need an anchor; on mobile we’ll use a bottom sheet
  if (!isMobile && !anchorEl) return null;

  // Desktop positioning
  const rect = !isMobile && anchorEl ? anchorEl.getBoundingClientRect() : null;

  // Add custom styles for color picker (once globally)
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

  // Shared content (color + thickness UI), styled more compactly on mobile
  const content = (
    <>
      {/* Header / grab handle on mobile */}
      {isMobile && (
        <div
          style={{
            width: "100%",
            display: "flex",
            justifyContent: "center",
            marginBottom: 10,
          }}
        >
          <div
            style={{
              width: 36,
              height: 4,
              borderRadius: 999,
              backgroundColor: "#e0e0e0",
            }}
          />
        </div>
      )}

      {/* Color Picker */}
      <div style={{ marginBottom: 16 }}>
        <label
          style={{
            display: "block",
            fontSize: "11px",
            fontWeight: 600,
            color: "#555",
            marginBottom: 8,
            letterSpacing: "0.3px",
            textTransform: "uppercase",
          }}
        >
          Color
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <input
            type="color"
            value={color}
            onChange={(e) => onColorChange(e.target.value)}
            className="custom-color-picker"
            style={{
              width: isMobile ? 48 : 56,
              height: isMobile ? 48 : 56,
              border: "none",
              borderRadius: 12,
              cursor: "pointer",
              padding: 0,
              transition: "all 0.2s ease",
              boxShadow:
                "0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.04)",
            }}
          />
          <div style={{ flex: 1 }}>
            <div
              style={{
                fontSize: "11px",
                color: "#888",
                marginBottom: 4,
                fontWeight: 500,
              }}
            >
              {color.toUpperCase()}
            </div>
            <div
              style={{
                height: 34,
                backgroundColor: color,
                borderRadius: 6,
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
            fontSize: "11px",
            fontWeight: 600,
            color: "#555",
            marginBottom: 8,
            letterSpacing: "0.3px",
            textTransform: "uppercase",
          }}
        >
          <span>Thickness</span>
          <span
            style={{
              fontSize: "12px",
              fontWeight: 700,
              color: "#333",
              backgroundColor: "#f0f0f0",
              padding: "2px 8px",
              borderRadius: 4,
            }}
          >
            {thickness}px
          </span>
        </label>
        <input
          type="range"
          min="1"
          max="16"
          value={thickness}
          onChange={(e) => onThicknessChange(Number(e.target.value))}
          style={{
            width: "100%",
            height: 6,
            borderRadius: 3,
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
            marginTop: 12,
            padding: 12,
            backgroundColor: "#f8f9fa",
            borderRadius: 8,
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
              maxWidth: 220,
              boxShadow: "0 1px 3px rgba(0, 0, 0, 0.1)",
            }}
          />
        </div>
      </div>

      {/* Mobile-only footer with Done button */}
      {isMobile && (
        <div
          style={{
            marginTop: 16,
            display: "flex",
            justifyContent: "flex-end",
            gap: 8,
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              backgroundColor: "#0d6efd",
              color: "#fff",
              borderRadius: 999,
              padding: "6px 16px",
              fontSize: "0.85rem",
              fontWeight: 500,
            }}
          >
            Done
          </button>
        </div>
      )}
    </>
  );

  // === DESKTOP POPOVER ======================================================
  if (!isMobile && rect) {
    return (
      <div
        ref={pickerRef}
        style={{
          position: "fixed",
          top: `${rect.bottom + 4}px`,
          left: `${rect.left}px`,
          backgroundColor: "white",
          border: "1px solid rgba(0, 0, 0, 0.08)",
          borderRadius: 12,
          padding: 20,
          boxShadow:
            "0 8px 24px rgba(0, 0, 0, 0.12), 0 2px 8px rgba(0, 0, 0, 0.08)",
          zIndex: 10000,
          minWidth: 300,
        }}
      >
        {content}
      </div>
    );
  }

  // === MOBILE BOTTOM SHEET ==================================================
  return (
    <div
      ref={pickerRef}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 10000,
        display: "flex",
        alignItems: "flex-end",
        justifyContent: "center",
      }}
    >
      {/* dimmed backdrop */}
      <div
        onClick={onClose}
        style={{
          position: "absolute",
          inset: 0,
          backgroundColor: "rgba(0,0,0,0.25)",
        }}
      />
      {/* sheet */}
      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 480,
          backgroundColor: "#fff",
          borderRadius: "16px 16px 0 0",
          padding: "12px 16px 18px",
          boxShadow: "0 -4px 18px rgba(0,0,0,0.18)",
        }}
      >
        {content}
      </div>
    </div>
  );
}
