import { describe, expect, it } from "vitest";
import { commandScore, keyLabels, matchesKey, type KeyEventLike } from "./keys";

const key = (k: string, mods: Partial<Omit<KeyEventLike, "key">> = {}): KeyEventLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("matchesKey", () => {
  it("matches a plain letter in either case, but not with Shift or a modifier", () => {
    expect(matchesKey(key("r"), "R", false)).toBe(true);
    expect(matchesKey(key("r"), "r", false)).toBe(true);
    expect(matchesKey(key("R", { shiftKey: true }), "R", false)).toBe(false);
    expect(matchesKey(key("r", { ctrlKey: true }), "R", false)).toBe(false);
    expect(matchesKey(key("r", { altKey: true }), "R", false)).toBe(false);
  });

  it("tells Shift+R from R", () => {
    expect(matchesKey(key("R", { shiftKey: true }), "Shift+R", false)).toBe(true);
    expect(matchesKey(key("r"), "Shift+R", false)).toBe(false);
  });

  it("reads Mod as Ctrl off a Mac and ⌘ on one", () => {
    expect(matchesKey(key("k", { ctrlKey: true }), "Mod+K", false)).toBe(true);
    expect(matchesKey(key("k", { metaKey: true }), "Mod+K", false)).toBe(false);
    expect(matchesKey(key("k", { metaKey: true }), "Mod+K", true)).toBe(true);
    expect(matchesKey(key("k", { ctrlKey: true }), "Mod+K", true)).toBe(false);
  });

  it("lets a symbol ignore the Shift its layout needs", () => {
    expect(matchesKey(key("?", { shiftKey: true }), "?", false)).toBe(true);
    expect(matchesKey(key("?"), "?", false)).toBe(true);
    expect(matchesKey(key("+", { shiftKey: true }), "Plus", false)).toBe(true);
    expect(matchesKey(key("=", { ctrlKey: true }), "Mod+=", false)).toBe(true);
    expect(matchesKey(key("+", { ctrlKey: true, shiftKey: true }), "Mod+Plus", false)).toBe(true);
    expect(matchesKey(key("-"), "-", false)).toBe(true);
    expect(matchesKey(key("-", { ctrlKey: true }), "-", false)).toBe(false);
    expect(matchesKey(key("["), "[", false)).toBe(true);
    expect(matchesKey(key("]"), "]", false)).toBe(true);
  });

  it("matches named keys exactly, Shift included", () => {
    expect(matchesKey(key("Home"), "Home", false)).toBe(true);
    expect(matchesKey(key(" "), "Space", false)).toBe(true);
    expect(matchesKey(key(" ", { shiftKey: true }), "Space", false)).toBe(false);
    expect(matchesKey(key(" ", { shiftKey: true }), "Shift+Space", false)).toBe(true);
    expect(matchesKey(key("F3", { shiftKey: true }), "Shift+F3", false)).toBe(true);
    expect(matchesKey(key("F3"), "Shift+F3", false)).toBe(false);
    expect(matchesKey(key("G", { ctrlKey: true, shiftKey: true }), "Mod+Shift+G", false)).toBe(true);
  });

  it("doesn't confuse digits with their shifted symbols", () => {
    expect(matchesKey(key("0", { ctrlKey: true }), "Mod+0", false)).toBe(true);
    expect(matchesKey(key("0", { ctrlKey: true, shiftKey: true }), "Mod+0", false)).toBe(false);
  });
});

describe("matchesKey with Alt", () => {
  it("reads the key pressed, not the character Option types on a Mac", () => {
    expect(matchesKey({ ...key("å", { altKey: true }), code: "KeyA" }, "Alt+A", true)).toBe(true);
    expect(matchesKey({ ...key("¡", { altKey: true }), code: "Digit1" }, "Alt+1", true)).toBe(true);
    expect(matchesKey({ ...key("1", { altKey: true }), code: "Digit1" }, "Alt+1", false)).toBe(true);
    expect(matchesKey({ ...key("a"), code: "KeyA" }, "Alt+A", false)).toBe(false);
  });
});

describe("keyLabels", () => {
  it("spells modifiers for the platform", () => {
    expect(keyLabels("Mod+Shift+G", false)).toEqual(["Ctrl", "Shift", "G"]);
    expect(keyLabels("Mod+Shift+G", true)).toEqual(["⌘", "⇧", "G"]);
    expect(keyLabels("ArrowRight", false)).toEqual(["→"]);
    expect(keyLabels("Mod+Plus", false)).toEqual(["Ctrl", "+"]);
    expect(keyLabels("?", false)).toEqual(["?"]);
  });
});

describe("commandScore", () => {
  it("matches words, not scattered letters", () => {
    expect(commandScore("Sepia theme theme:sepia", "sepia")).toBeGreaterThan(0);
    expect(commandScore("Ask PaperPal (AI) panel:ai", "sepia", ["assistant", "question", "chat"])).toBe(0);
  });
  it("finds a row by a word's start, a keyword, or a phrase inside it", () => {
    expect(commandScore("Fit width zoom:fit-width", "wid")).toBeGreaterThan(0);
    expect(commandScore("Contents (outline) rail:outline", "toc", ["bookmarks", "toc"])).toBeGreaterThan(0);
    expect(commandScore("Go to page… page:go", "go to")).toBe(1);
  });
  it("ranks a label that starts with the words above one that only contains them", () => {
    expect(commandScore("Zoom in zoom:in", "zoom")).toBeGreaterThan(commandScore("Actual size (100%) zoom:actual", "zoom", ["100"]));
  });
  it("shows everything for an empty search", () => {
    expect(commandScore("Anything", "  ")).toBe(1);
  });
});
