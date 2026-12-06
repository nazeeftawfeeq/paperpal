import { describe, expect, it } from "vitest";

import { decodeAskAIEvent, parseSseBuffer } from "./stream";

describe("parseSseBuffer", () => {
  it("parses complete events and preserves trailing incomplete frames", () => {
    const first = parseSseBuffer('event: sources\ndata: {"sources":[]}\n\nevent: delta\ndata: {"text":"hel');
    expect(first.events).toEqual([{ event: "sources", data: '{"sources":[]}' }]);
    expect(first.remainder).toBe('event: delta\ndata: {"text":"hel');

    const second = parseSseBuffer(`${first.remainder}lo"}\n\n`);
    expect(second.events).toEqual([{ event: "delta", data: '{"text":"hello"}' }]);
    expect(second.remainder).toBe("");
  });

  it("handles CRLF separators, comments, and multi-line data fields", () => {
    const raw = ": keepalive\r\nevent: delta\r\ndata: line1\r\ndata: line2\r\n\r\n";
    expect(parseSseBuffer(raw)).toEqual({
      events: [{ event: "delta", data: "line1\nline2" }],
      remainder: "",
    });
  });
});

describe("decodeAskAIEvent", () => {
  it("decodes sources, delta, done, and error events", () => {
    expect(decodeAskAIEvent({ event: "sources", data: '{"sources":[{"index":1,"page":2,"text":"hi"}]}' })).toEqual({
      type: "sources",
      sources: [{ index: 1, page: 2, text: "hi" }],
    });
    expect(decodeAskAIEvent({ event: "delta", data: '{"text":"chunk"}' })).toEqual({
      type: "delta",
      text: "chunk",
    });
    expect(
      decodeAskAIEvent({
        event: "done",
        data: JSON.stringify({ conversation: { id: 7, ai_response: "chunk" } }),
      }),
    ).toEqual({
      type: "done",
      conversation: { id: 7, ai_response: "chunk" },
    });
    expect(decodeAskAIEvent({ event: "error", data: '{"error":"boom"}' })).toEqual({
      type: "error",
      error: "boom",
    });
  });

  it("decodes related_documents when included on a sources event", () => {
    const related = [
      { id: 42, title: "Related Paper", type: "document", similarity_score: 0.88, best_page: 3, excerpt: "snippet" },
    ];
    expect(
      decodeAskAIEvent({
        event: "sources",
        data: JSON.stringify({ sources: [{ index: 1, page: 2, text: "hi" }], related_documents: related }),
      }),
    ).toEqual({
      type: "sources",
      sources: [{ index: 1, page: 2, text: "hi" }],
      related_documents: related,
    });
  });

  it("ignores malformed JSON and unknown events", () => {
    expect(decodeAskAIEvent({ event: "delta", data: "{not json" })).toBeNull();
    expect(decodeAskAIEvent({ event: "ping", data: "{}" })).toBeNull();
    expect(decodeAskAIEvent({ event: "delta", data: '{"text": 123}' })).toBeNull();
  });
});
