/**
 * Keyboard shortcuts as strings: modifiers and one key joined by `+`, such as `Mod+K`,
 * `Shift+R`, `?`, `Home`, `F3`. `Mod` is ⌘ on a Mac and Ctrl elsewhere; `Plus` is the `+` key.
 * Pure functions, so the matching is unit-tested (keys.test.ts).
 */

export type KeyEventLike = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"> & { code?: string };

export const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

interface Parsed {
  key: string;
  mod: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

function parse(spec: string): Parsed {
  const parts = spec.split("+");
  const key = parts.pop() ?? "";
  return {
    key,
    mod: parts.includes("Mod"),
    ctrl: parts.includes("Ctrl"),
    shift: parts.includes("Shift"),
    alt: parts.includes("Alt"),
  };
}

/** The event's key in the spelling specs use: `Space`, `Plus`, letters in lower case. */
function keyOf(e: KeyEventLike): string {
  // With Alt (Option on a Mac) a letter or digit types another character ("å" for Alt+A), so
  // read which key was pressed instead.
  const physical = e.altKey && e.code ? /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code) : null;
  if (physical) return (physical[1] ?? physical[2]).toLowerCase();
  if (e.key === " ") return "Space";
  if (e.key === "+") return "Plus";
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

/** A typed symbol (`?`, `+`, `=`, `[`): which Shift it needs depends on the keyboard layout. */
function isSymbol(key: string) {
  return key === "Plus" || (key.length === 1 && !/[a-z0-9]/i.test(key));
}

export function matchesKey(e: KeyEventLike, spec: string, mac = isMac()): boolean {
  const want = parse(spec);
  const key = want.key.length === 1 ? want.key.toLowerCase() : want.key;
  if (keyOf(e) !== key) return false;
  const ctrl = want.ctrl || (want.mod && !mac);
  const meta = want.mod && mac;
  if (e.ctrlKey !== ctrl || e.metaKey !== meta || e.altKey !== want.alt) return false;
  // `?` is Shift+/ on one layout and its own key on another, so a symbol ignores Shift
  // unless the spec names it.
  if (isSymbol(key) && !want.shift) return true;
  return e.shiftKey === want.shift;
}

const NAMES: Record<string, [mac: string, other: string]> = {
  Mod: ["⌘", "Ctrl"],
  Ctrl: ["⌃", "Ctrl"],
  Shift: ["⇧", "Shift"],
  Alt: ["⌥", "Alt"],
  ArrowLeft: ["←", "←"],
  ArrowRight: ["→", "→"],
  ArrowUp: ["↑", "↑"],
  ArrowDown: ["↓", "↓"],
  Escape: ["Esc", "Esc"],
  PageUp: ["Page Up", "Page Up"],
  PageDown: ["Page Down", "Page Down"],
  Plus: ["+", "+"],
  Space: ["Space", "Space"],
};

/** The keys of a shortcut to show, one label per key: `["Ctrl", "K"]` or `["⌘", "K"]`. */
export function keyLabels(spec: string, mac = isMac()): string[] {
  const parts = spec.split("+");
  // "Mod++" can't be written, so `Plus` stands for the key; a lone "+" is the key itself.
  return parts.map((part) => {
    const name = NAMES[part];
    if (name) return mac ? name[0] : name[1];
    return part.length === 1 ? part.toUpperCase() : part;
  });
}

/** A shortcut as one string, for a tooltip: "Ctrl+Shift+G" here, "⌘⇧G" on a Mac. */
export function shortcutText(spec: string, mac = isMac()): string {
  const labels = keyLabels(spec, mac);
  return labels.join(labels.some((k) => k.length > 1) ? "+" : "");
}

/** Typing in a text field: letter shortcuts must leave it alone. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return !!el.closest("input, textarea, select, [contenteditable=''], [contenteditable=true]");
}

/**
 * How well a palette row matches what was typed (cmdk's `filter`): words, not scattered letters,
 * so "sepia" finds "Sepia theme" and not "aSk PaPerpal". 0 hides the row. Every typed word must
 * start a word of the row's text or keywords; a match at the start of the label ranks highest.
 */
export function commandScore(value: string, search: string, keywords: string[] = []): number {
  const typed = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!typed.length) return 1;
  const text = [value, ...keywords].join(" ").toLowerCase();
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!typed.every((t) => words.some((w) => w.startsWith(t)) || text.includes(t))) return 0;
  const label = value.toLowerCase();
  if (label.startsWith(typed.join(" "))) return 1;
  return typed.every((t) => label.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(t))) ? 0.8 : 0.5;
}
