import { describe, expect, it } from "vitest";

import type { AIConversationData } from "../ai/types";
import { aiAnswerToNoteNodes, markdownToTiptapBlocks } from "./aiToNote";
import { tiptapToMarkdown } from "./markdown";

function makeConversation(overrides: Partial<AIConversationData> = {}): AIConversationData {
  return {
    id: 1,
    user: { id: 1, username: "alice", first_name: "Alice", last_name: "" },
    document: 10,
    user_question: "What are the key findings?",
    ai_response: [
      "The paper reports **two findings**:",
      "",
      "- Zebrafish appear early [1].",
      "- A made-up source is dropped [9].",
      "",
      "See [docs](https://example.com) and [bad](javascript:alert(1)).",
    ].join("\n"),
    page_reference: null,
    cited_text: "",
    sources: [
      { index: 1, page: 3, text: "zebrafish retrieval excerpt" },
      { index: 2, page: 5, text: "unused source excerpt" },
    ],
    ai_model: "gpt-4o-mini",
    token_count: 100,
    created_at: "2026-11-27T00:00:00Z",
    ...overrides,
  };
}

describe("markdownToTiptapBlocks", () => {
  it("converts headings, lists, blockquotes, code blocks, tables and safe inline marks", () => {
    const md = [
      "#### Deep heading",
      "",
      "Plain **bold** *italic* ~~old~~ `code` [ok](https://example.com) [nope](javascript:alert(1))",
      "",
      "> A quote",
      "",
      "```py",
      "x = 1",
      "```",
      "",
      "| Metric | Value |",
      "| --- | --- |",
      "| WER | 4.2% |",
    ].join("\n");

    const blocks = markdownToTiptapBlocks(md);
    expect(blocks[0]).toMatchObject({ type: "heading", attrs: { level: 3 } });
    expect(blocks[1].type).toBe("paragraph");
    const serialized = tiptapToMarkdown({ type: "doc", content: blocks });
    expect(serialized).toContain("### Deep heading");
    expect(serialized).toContain("**bold**");
    expect(serialized).toContain("*italic*");
    expect(serialized).toContain("~~old~~");
    expect(serialized).toContain("`code`");
    expect(serialized).toContain("[ok](https://example.com)");
    expect(serialized).not.toContain("javascript:");
    expect(serialized).toContain("> A quote");
    expect(serialized).toContain("```py\nx = 1\n```");
    expect(serialized).toContain("- **Metric**: WER · **Value**: 4.2%");
  });
});

describe("aiAnswerToNoteNodes", () => {
  it("builds a heading, rich answer body with invalid citations dropped, and clickable cited source cards", () => {
    const nodes = aiAnswerToNoteNodes(makeConversation());
    expect(nodes[0]).toEqual({
      type: "heading",
      attrs: { level: 3 },
      content: [{ type: "text", text: "What are the key findings?" }],
    });

    const quoteNodes = nodes.filter((n) => n.type === "annotationQuote");
    // Only Source [1] was cited inline; Source [2] wasn't cited.
    expect(quoteNodes).toHaveLength(1);
    expect(quoteNodes[0].attrs).toMatchObject({
      pageIndex: 2,
      kind: "quote",
      quote: "zebrafish retrieval excerpt",
      author: "Source [1]",
    });

    const md = tiptapToMarkdown({ type: "doc", content: nodes });
    expect(md).toContain("### What are the key findings?");
    expect(md).toContain("Zebrafish appear early [1].");
    expect(md).not.toContain("[9]");
    expect(md).toContain("> zebrafish retrieval excerpt");
    expect(md).toContain("— p. 3 (Source [1])");
  });

  it("keeps all sources when the answer did not cite any inline, and falls back to page references for legacy answers", () => {
    const uncited = aiAnswerToNoteNodes(
      makeConversation({ ai_response: "A summary with no inline marks." }),
    );
    expect(uncited.filter((n) => n.type === "annotationQuote")).toHaveLength(2);

    const legacy = aiAnswerToNoteNodes(
      makeConversation({ ai_response: "Discussed on page 4.", sources: [], page_reference: 2 }),
    );
    const md = tiptapToMarkdown({ type: "doc", content: legacy });
    expect(md).toContain("*Sources: p. 2, p. 4*");
  });
});
