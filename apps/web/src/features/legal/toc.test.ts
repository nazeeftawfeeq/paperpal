import { describe, expect, it } from "vitest";

import privacyMarkdown from "./privacy.md?raw";
import { extractHeadings, slugify, splitHeading } from "./toc";

describe("slugify", () => {
  it("makes lowercase, hyphenated, punctuation-free slugs", () => {
    expect(slugify("How it’s used")).toBe("how-its-used");
    expect(slugify("Who else handles it?")).toBe("who-else-handles-it");
    expect(slugify("Cookies & browser storage")).toBe("cookies-and-browser-storage");
    expect(slugify("  Déjà vu — again  ")).toBe("deja-vu-again");
    expect(slugify("!!!")).toBe("section");
  });
});

describe("splitHeading", () => {
  it("reads a custom {#id} and strips it from the text", () => {
    expect(splitHeading("Cookies and browser storage {#cookies}")).toEqual({
      text: "Cookies and browser storage",
      id: "cookies",
    });
    expect(splitHeading("Plain heading")).toEqual({ text: "Plain heading", id: null });
  });
});

describe("extractHeadings", () => {
  it("lists level-2 headings in order with unique ids", () => {
    const md = [
      "# Title",
      "## First",
      "text",
      "### Not this one",
      "## Second {#two}",
      "```",
      "## Inside a code fence",
      "```",
      "## First",
      "## First",
    ].join("\n");
    expect(extractHeadings(md)).toEqual([
      { id: "first", text: "First" },
      { id: "two", text: "Second" },
      { id: "first-2", text: "First" },
      { id: "first-3", text: "First" },
    ]);
  });

  it("gives every section of privacy.md an id, including #cookies for deep links", () => {
    const headings = extractHeadings(privacyMarkdown);
    expect(headings.length).toBeGreaterThanOrEqual(10);
    const ids = headings.map((h) => h.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain("cookies");
    expect(ids).toContain("contact");
    for (const h of headings) {
      expect(h.text).not.toMatch(/[{}#]/);
      expect(h.id).toMatch(/^[a-z0-9-]+$/);
    }
  });
});
