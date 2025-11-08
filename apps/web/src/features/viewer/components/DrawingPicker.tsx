import { useEffect, useRef } from "react";

interface DrawingPickerProps {
  color: string;
  thickness: number;
  onColorChange: (color: string) => void;
  onThicknessChange: (thickness: number) => void;
  onClose: () => void;
  anchorEl: HTMLElement | null;
}

const PRESET_COLORS = [
  "#000000",
  "#1D4ED8", // blue
  "#DC2626", // red
  "#16A34A", // green
  "#F59E0B", // amber
  "#7C3AED", // purple
];

export function DrawingPicker({
  color,
  thickness,
  onColorChange,
  onThicknessChange,
  onClose,
  anchorEl,
}: DrawingPickerProps) {
  const pickerRef = useRef<HTMLDivElement>(null);
  const colorInputRef = useRef<HTMLInputElement | null>(null);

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

  // Desktop still needs anchor; mobile uses bottom sheet
  if (!isMobile && !anchorEl) return null;

  const rect = !isMobile && anchorEl ? anchorEl.getBoundingClientRect() : null;

  // Global color input tweaks
  const styleEl = document.getElementById("color-picker-styles");
  if (!styleEl) {
    const style = document.createElement("style");
    style.id = "color-picker-styles";
    style.textContent = `
      .custom-color-picker::-webkit-color-swatch-wrapper {
        padding: 0;
        border-radius: 10px;
      }
      .custom-color-picker::-webkit-color-swatch {
        border: none;
        border-radius: 10px;
      }
      .custom-color-picker::-moz-color-swatch {
        border: none;
        border-radius: 10px;
      }
    `;
    document.head.appendChild(style);
  }

  const content = (
    <>
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          marginBottom: isMobile ? 8 : 12,
          gap: 8,
        }}
      >
        <div>
          <div
            style={{
              fontSize: "0.8rem",
              fontWeight: 600,
              letterSpacing: "0.04em",
              textTransform: "uppercase",
              color: "#6B7280",
            }}
          >
            Drawing style
          </div>
          <div
            style={{
              fontSize: "0.75rem",
              color: "#9CA3AF",
              marginTop: 2,
            }}
          >
            Adjust color & thickness
          </div>
        </div>
        {!isMobile && (
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              background: "transparent",
              width: 24,
              height: 24,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              fontSize: 18,
              lineHeight: 1,
              color: "#6B7280",
            }}
            aria-label="Close drawing picker"
          >
            ×
          </button>
        )}
      </div>

      {/* Quick colors + custom color */}
      <div style={{ marginBottom: 16 }}>
        <div
          style={{
            fontSize: "0.7rem",
            fontWeight: 600,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "#9CA3AF",
            marginBottom: 6,
          }}
        >
          Colors
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          {/* Preset swatches */}
          <div style={{ display: "flex", gap: 8 }}>
            {PRESET_COLORS.map((c) => {
              const isActive = c.toLowerCase() === color.toLowerCase();
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => onColorChange(c)}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: "999px",
                    border: isActive
                      ? "2px solid #0D6EFD"
                      : "1px solid rgba(0,0,0,0.12)",
                    padding: 0,
                    backgroundColor: "#fff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  <div
                    style={{
                      width: 18,
                      height: 18,
                      borderRadius: "999px",
                      backgroundColor: c,
                    }}
                  />
                </button>
              );
            })}
          </div>

          {/* Custom color square + hex pill */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              marginLeft: 4,
            }}
          >
            <input
              ref={colorInputRef}
              type="color"
              value={color}
              onChange={(e) => onColorChange(e.target.value)}
              className="custom-color-picker"
              style={{
                width: 34,
                height: 34,
                border: "none",
                borderRadius: 10,
                cursor: "pointer",
                padding: 0,
                boxShadow:
                  "0 2px 8px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.04)",
              }}
            />
            <button
              type="button"
              onClick={() => colorInputRef.current?.click()}
              style={{
                border: "none",
                backgroundColor: "#F3F4F6",
                borderRadius: 999,
                padding: "2px 8px",
                fontSize: "0.75rem",
                fontWeight: 500,
                color: "#111827",
                cursor: "pointer",
              }}
            >
              {color.toUpperCase()}
            </button>
          </div>
        </div>
      </div>

      {/* Thickness */}
      <div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 8,
          }}
        >
          <span
            style={{
              fontSize: "0.7rem",
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "#9CA3AF",
            }}
          >
            Thickness
          </span>
          <span
            style={{
              fontSize: "0.8rem",
              fontWeight: 600,
              color: "#111827",
            }}
          >
            {thickness}px
          </span>
        </div>
        <input
          type="range"
          min="1"
          max="16"
          value={thickness}
          onChange={(e) => onThicknessChange(Number(e.target.value))}
          style={{
            width: "100%",
            height: 6,
            borderRadius: 999,
            outline: "none",
            cursor: "pointer",
            WebkitAppearance: "none",
            appearance: "none",
            background: "linear-gradient(to right, #E5E7EB 0%, #E5E7EB 100%)",
          }}
        />
        <div
          style={{
            marginTop: 14,
            padding: 12,
            backgroundColor: "#F9FAFB",
            borderRadius: 10,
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

      {/* Mobile footer */}
      {isMobile && (
        <div
          style={{
            marginTop: 16,
            display: "flex",
            justifyContent: "flex-end",
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              backgroundColor: "#0D6EFD",
              color: "#fff",
              borderRadius: 999,
              padding: "7px 18px",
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

  // Desktop popover
  if (!isMobile && rect) {
    return (
      <div
        ref={pickerRef}
        style={{
          position: "fixed",
          top: `${rect.bottom + 4}px`,
          left: `${rect.left}px`,
          backgroundColor: "#ffffff",
          border: "1px solid rgba(0, 0, 0, 0.08)",
          borderRadius: 14,
          padding: 18,
          boxShadow:
            "0 12px 30px rgba(0, 0, 0, 0.18), 0 2px 8px rgba(0, 0, 0, 0.08)",
          zIndex: 10000,
          minWidth: 320,
        }}
      >
        {content}
      </div>
    );
  }

  // Mobile bottom sheet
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
      <div
        onClick={onClose}
        style={{
          position: "absolute",
          inset: 0,
          backgroundColor: "rgba(0,0,0,0.25)",
        }}
      />
      <div
        style={{
          position: "relative",
          width: "100%",
          maxWidth: 480,
          backgroundColor: "#ffffff",
          borderRadius: "16px 16px 0 0",
          padding: "12px 16px 18px",
          boxShadow: "0 -4px 18px rgba(0,0,0,0.18)",
        }}
      >
        <div
          style={{
            width: 40,
            height: 4,
            borderRadius: 999,
            backgroundColor: "#E5E7EB",
            margin: "0 auto 8px",
          }}
        />
        {content}
      </div>
    </div>
  );
}
