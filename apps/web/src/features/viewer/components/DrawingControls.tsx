interface DrawingControlsProps {
  color: string;
  thickness: number;
  onColorChange: (color: string) => void;
  onThicknessChange: (thickness: number) => void;
}

export function DrawingControls({
  color,
  thickness,
  onColorChange,
  onThicknessChange,
}: DrawingControlsProps) {
  const predefinedColors = [
    "#DC2626", // Red
    "#EA580C", // Orange
    "#D97706", // Amber
    "#16A34A", // Green
    "#2563EB", // Blue
    "#9333EA", // Purple
    "#DB2777", // Pink
    "#000000", // Black
  ];

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: "12px",
        paddingLeft: "12px",
        borderLeft: "1px solid rgba(0, 0, 0, 0.15)",
      }}
    >
      {/* Color Picker */}
      <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
        <span style={{ fontSize: "12px", color: "#666", fontWeight: 500 }}>
          Color:
        </span>
        <div style={{ display: "flex", gap: "4px" }}>
          {predefinedColors.map((c) => (
            <button
              key={c}
              onClick={() => onColorChange(c)}
              style={{
                width: "24px",
                height: "24px",
                borderRadius: "50%",
                backgroundColor: c,
                border:
                  color === c
                    ? "2px solid #0d6efd"
                    : "2px solid rgba(0, 0, 0, 0.1)",
                cursor: "pointer",
                padding: 0,
                transition: "all 0.15s ease",
                transform: color === c ? "scale(1.1)" : "scale(1)",
              }}
              title={c}
            />
          ))}
          {/* Custom color input */}
          <div style={{ position: "relative" }}>
            <input
              type="color"
              value={color}
              onChange={(e) => onColorChange(e.target.value)}
              style={{
                width: "24px",
                height: "24px",
                borderRadius: "50%",
                border: "2px solid rgba(0, 0, 0, 0.1)",
                cursor: "pointer",
                padding: 0,
              }}
              title="Custom color"
            />
          </div>
        </div>
      </div>

      {/* Thickness Slider */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: "8px",
          minWidth: "120px",
        }}
      >
        <span style={{ fontSize: "12px", color: "#666", fontWeight: 500 }}>
          Size:
        </span>
        <input
          type="range"
          min="1"
          max="12"
          value={thickness}
          onChange={(e) => onThicknessChange(Number(e.target.value))}
          style={{
            flex: 1,
            height: "4px",
            borderRadius: "2px",
            outline: "none",
            cursor: "pointer",
          }}
        />
        <span
          style={{
            fontSize: "11px",
            color: "#666",
            minWidth: "20px",
            textAlign: "right",
          }}
        >
          {thickness}px
        </span>
      </div>
    </div>
  );
}
