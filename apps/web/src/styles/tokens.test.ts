import { describe, expect, it } from "vitest";

type Rgb = readonly [number, number, number];
type Oklch = readonly [number, number, number];

// Vitest stubs `.css?raw` to "" when CSS processing is disabled; load the raw stylesheet via Node fs
// (dynamic specifier avoids requiring `@types/node` in `tsconfig.app.json`).
async function loadAppCss(): Promise<string> {
  const modName = ["node", "fs/promises"].join(":");
  const fs = (await import(/* @vite-ignore */ modName)) as {
    readFile(path: URL, encoding: "utf8"): Promise<string>;
  };
  return fs.readFile(new URL("./app.css", import.meta.url), "utf8");
}

function extractBlock(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tokens: Record<string, string> = {};
  let found = false;
  for (const match of css.matchAll(new RegExp(`(?:^|[\\s;}])${escaped}\\s*\\{([^}]*)\\}`, "g"))) {
    found = true;
    for (const [, name, value] of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);?/g)) {
      tokens[name] = value.trim();
    }
  }
  if (!found) {
    throw new Error(`CSS block not found for selector: ${selector}`);
  }
  return tokens;
}

function parseOklch(value: string): Oklch {
  const match = value.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!match) throw new Error(`Expected opaque oklch(L C H), got: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** CSS Color 4 OKLCH -> clamped linear sRGB (Bjorn Ottosson OKLab matrices). */
function oklchToLinearSrgb([L, C, H]: Oklch): Rgb {
  const rad = (H * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [
    clamp(+4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(oklchToLinearSrgb(parseOklch(fg)));
  const l2 = relativeLuminance(oklchToLinearSrgb(parseOklch(bg)));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const appCss = await loadAppCss();
const light = extractBlock(appCss, ":root");
const themes: Record<string, Record<string, string>> = {
  light,
  dark: { ...light, ...extractBlock(appCss, '[data-theme="dark"]') },
  sepia: { ...light, ...extractBlock(appCss, '[data-theme="sepia"]') },
};

const TEXT_PAIRS: readonly (readonly [string, string])[] = [
  ["--foreground", "--background"],
  ["--card-foreground", "--card"],
  ["--popover-foreground", "--popover"],
  ["--primary-foreground", "--primary"],
  ["--secondary-foreground", "--secondary"],
  ["--muted-foreground", "--background"],
  ["--muted-foreground", "--card"],
  ["--muted-foreground", "--muted"],
  ["--accent-foreground", "--accent"],
  ["--primary", "--background"],
  ["--primary", "--card"],
  ["--primary", "--muted"],
  ["--destructive", "--background"],
  ["--destructive", "--card"],
  ["--foreground", "--canvas"],
];

describe("design tokens (app.css)", () => {
  it.each(Object.entries(themes))("%s theme passes WCAG AA (>= 4.5:1) on all text token pairs", (name, tokens) => {
    for (const [fg, bg] of TEXT_PAIRS) {
      const ratio = contrastRatio(tokens[fg], tokens[bg]);
      expect(ratio, `${name}: ${fg} on ${bg} (${ratio.toFixed(2)}:1)`).toBeGreaterThanOrEqual(4.5);
    }
    // Canvas is the backdrop behind PDF pages/previews; muted text on it must still pass >= 3:1 (AA large/UI).
    const canvasMuted = contrastRatio(tokens["--muted-foreground"], tokens["--canvas"]);
    expect(
      canvasMuted,
      `${name}: --muted-foreground on --canvas (${canvasMuted.toFixed(2)}:1)`,
    ).toBeGreaterThanOrEqual(name === "sepia" ? 3.0 : 4.5);
  });

  it("keeps Light mode crisp white + neutral stone, distinct from Viewer Sepia", () => {
    const [lightBgL, lightBgC] = parseOklch(themes.light["--background"]);
    const [lightCardL, lightCardC] = parseOklch(themes.light["--card"]);
    const [, lightCanvasC] = parseOklch(themes.light["--canvas"]);
    const [sepiaBgL, sepiaBgC] = parseOklch(themes.sepia["--background"]);

    expect(lightBgL).toBe(1);
    expect(lightBgC).toBe(0);
    expect(lightCardL).toBe(1);
    expect(lightCardC).toBe(0);
    expect(lightCanvasC).toBeLessThanOrEqual(0.003);
    expect(sepiaBgC).toBeGreaterThanOrEqual(0.015);
    expect(sepiaBgL).toBeLessThan(lightBgL);
  });
});
