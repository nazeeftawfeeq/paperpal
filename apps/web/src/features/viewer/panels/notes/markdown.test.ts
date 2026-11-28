import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";

import { countWords, isNoteEmpty, noteFilename, tiptapToMarkdown } from "./markdown";
import { annotationQuoteNodeJSON, annotationToQuoteAttrs, parseDragAnnotation } from "./quote";
import type { AnnotationRow } from "../../annotations/sync";

describe("notebook markdown export", () => {
  it("detects empty documents accurately", () => {
    expect(isNoteEmpty(null)).toBe(true);
    expect(isNoteEmpty({ type: "doc", content: [{ type: "paragraph" }] })).toBe(true);
    expect(isNoteEmpty({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "   " }] }] })).toBe(true);
    expect(isNoteEmpty({ type: "doc", content: [{ type: "horizontalRule" }] })).toBe(false);
    expect(
      isNoteEmpty({
        type: "doc",
        content: [{ type: "annotationQuote", attrs: { pageIndex: 0, kind: "area" } }],
      }),
    ).toBe(false);
  });

  it("serializes headings, inline marks, lists, blockquotes, code blocks and dividers", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Summary" }] },
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Key " },
            { type: "text", text: "bold", marks: [{ type: "bold" }] },
            { type: "text", text: ", " },
            { type: "text", text: "italic", marks: [{ type: "italic" }] },
            { type: "text", text: ", " },
            { type: "text", text: "strike", marks: [{ type: "strike" }] },
            { type: "text", text: ", " },
            { type: "text", text: "under", marks: [{ type: "underline" }] },
            { type: "text", text: ", " },
            { type: "text", text: "a`b", marks: [{ type: "code" }] },
            { type: "text", text: " and " },
            {
              type: "text",
              text: "paper",
              marks: [{ type: "link", attrs: { href: "https://arxiv.org/abs/1706.03762" } }],
            },
            { type: "text", text: "." },
          ],
        },
        {
          type: "bulletList",
          content: [
            {
              type: "listItem",
              content: [
                { type: "paragraph", content: [{ type: "text", text: "First item" }] },
                {
                  type: "orderedList",
                  attrs: { start: 2 },
                  content: [
                    { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Nested two" }] }] },
                    { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Nested three" }] }] },
                  ],
                },
              ],
            },
            { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "Second item" }] }] },
          ],
        },
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Quoted thought" }] }],
        },
        {
          type: "codeBlock",
          attrs: { language: "python" },
          content: [{ type: "text", text: "def f():\n    return ```raw```" }],
        },
        { type: "horizontalRule" },
      ],
    };

    const md = tiptapToMarkdown(doc, { title: "Attention Is All You Need" });
    expect(md).toBe(
      [
        "# Attention Is All You Need — Notes",
        "",
        "# Summary",
        "",
        "Key **bold**, *italic*, ~~strike~~, <u>under</u>, ``a`b`` and [paper](https://arxiv.org/abs/1706.03762).",
        "",
        "- First item",
        "  2. Nested two",
        "  3. Nested three",
        "- Second item",
        "",
        "> Quoted thought",
        "",
        "````python",
        "def f():",
        "    return ```raw```",
        "````",
        "",
        "---",
        "",
      ].join("\n"),
    );
  });

  it("drops unsafe link protocols when serializing", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "bad",
              marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
            },
          ],
        },
      ],
    };
    expect(tiptapToMarkdown(doc)).toBe("bad\n");
  });

  it("serializes annotationQuote blocks for highlights, notes and untitled areas", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        annotationQuoteNodeJSON({
          annotationId: "a1",
          pageIndex: 2,
          rect: { x: 10, y: 20, width: 100, height: 14 },
          kind: "highlight",
          color: "#FFD54F",
          quote: "Scaling laws hold across orders of magnitude.",
          comment: "Compare with Table 2",
          author: "Ada",
        }),
        annotationQuoteNodeJSON({
          annotationId: "a2",
          pageIndex: 4,
          rect: { x: 0, y: 0, width: 20, height: 20 },
          kind: "note",
          color: "#4DABF7",
          quote: "",
          comment: "Check appendix derivation",
          author: "Ada",
        }),
        annotationQuoteNodeJSON({
          annotationId: "a3",
          pageIndex: 0,
          rect: { x: 50, y: 50, width: 100, height: 80 },
          kind: "area",
          color: "#51CF66",
          quote: "",
          comment: "",
          author: "",
        }),
      ],
    };

    expect(tiptapToMarkdown(doc)).toBe(
      [
        "> Scaling laws hold across orders of magnitude.",
        ">",
        "> — p. 3 (Ada)",
        "",
        "Compare with Table 2",
        "",
        "> Check appendix derivation",
        ">",
        "> — Comment pin, p. 5 (Ada)",
        "",
        "> *(Area · p. 1)*",
        "",
      ].join("\n"),
    );
  });

  it("builds safe download filenames and counts words", () => {
    expect(noteFilename("Attention Is All You Need.pdf")).toBe("attention-is-all-you-need-notes.md");
    expect(noteFilename("   ")).toBe("paper-notes.md");
    expect(countWords("")).toBe(0);
    expect(countWords("  one   two\nthree ")).toBe(3);
  });
});

describe("annotation quote drag payload helpers", () => {
  const sampleRow: AnnotationRow = {
    id: 1,
    client_id: "11111111-1111-1111-1111-111111111111",
    document: 5,
    user: { id: 2, username: "alice", first_name: "Alice", last_name: "L" },
    kind: "highlight",
    page_index: 3,
    rects: [
      [72, 100, 300, 114],
      [72, 116, 250, 130],
    ],
    ink: [],
    text: "  Quoted sentence  ",
    comment: " My thought ",
    color: "#FFD54F",
    font_size: null,
    tags: ["important"],
    resolved_at: null,
    resolved_by: null,
    comments: [],
    sort_key: "000003:000100.00:000072.00",
    created_at: "2026-11-27T00:00:00Z",
    updated_at: "2026-11-27T00:00:00Z",
  };

  it("converts a synced annotation row into quote attributes with bounding rect", () => {
    const attrs = annotationToQuoteAttrs(sampleRow);
    expect(attrs).toEqual({
      annotationId: sampleRow.client_id,
      pageIndex: 3,
      rect: { x: 72, y: 100, width: 228, height: 30 },
      kind: "highlight",
      color: "#FFD54F",
      quote: "Quoted sentence",
      comment: "My thought",
      author: "Alice L",
    });
  });

  it("round-trips valid drag JSON and rejects malformed payloads", () => {
    const attrs = annotationToQuoteAttrs(sampleRow);
    expect(parseDragAnnotation(JSON.stringify(attrs))).toEqual(attrs);
    expect(parseDragAnnotation("")).toBeNull();
    expect(parseDragAnnotation("{bad json")).toBeNull();
    expect(parseDragAnnotation(JSON.stringify({ ...attrs, kind: "bogus" }))).toBeNull();
    expect(parseDragAnnotation(JSON.stringify({ ...attrs, color: "red" }))).toBeNull();
    expect(parseDragAnnotation(JSON.stringify({ ...attrs, pageIndex: -1 }))).toBeNull();
  });
});
