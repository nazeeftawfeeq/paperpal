/**
 * Pure styling helpers for the Figma-style Comment pin (default colour, contrast ink, cursor SVG).
 */

/** Default colour for new comment pins (clean palette blue instead of legacy Acrobat yellow). */
export const COMMENT_PIN_DEFAULT_COLOR = "#4DABF7";

/** Pick high-contrast foreground ink (charcoal or white) for a 6-digit hex pin background. */
export function pinInkColor(hex: string): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return "#18181B";
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const lum = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  return lum > 0.45 ? "#18181B" : "#FFFFFF";
}

/** Matching teardrop pin cursor (with a small `+`) for when the Comment pin tool is active. */
export function commentPinCursor(color: string) {
  const ink = pinInkColor(color);
  return {
    svg:
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
      '<path d="M12.5 2C7.253 2 3 6.253 3 11.5v7.3A2.2 2.2 0 0 0 5.2 21h7.3c5.247 0 9.5-4.253 9.5-9.5S17.747 2 12.5 2Z" ' +
      'fill="none" stroke="rgba(0,0,0,0.45)" stroke-width="3.2" stroke-linejoin="round"/>' +
      `<path d="M12.5 2C7.253 2 3 6.253 3 11.5v7.3A2.2 2.2 0 0 0 5.2 21h7.3c5.247 0 9.5-4.253 9.5-9.5S17.747 2 12.5 2Z" ` +
      `fill="${color}" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>` +
      `<path d="M12.5 8.2v6.6M9.2 11.5h6.6" stroke="${ink}" stroke-width="1.8" stroke-linecap="round"/>` +
      "</svg>",
    hotspot: { x: 4, y: 20 },
  };
}
