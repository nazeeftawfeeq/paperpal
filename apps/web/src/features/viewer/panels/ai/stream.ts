/**
 * Pure SSE (Server-Sent Events) framing parser and event decoder for streaming `ask_ai`
 * answers (specs/viewer.md Phase 6). Unit-tested in stream.test.ts.
 */
import type { WebClipRelatedDocument } from "../../../../lib/api";
import type { Source } from "./citations";
import type { AIConversationData } from "./types";

export interface RawSseEvent {
  event: string;
  data: string;
}

export type AskAIStreamEvent =
  | { type: "sources"; sources: Source[]; related_documents?: WebClipRelatedDocument[] }
  | { type: "delta"; text: string }
  | { type: "done"; conversation: AIConversationData }
  | { type: "error"; error: string };

/**
 * Extract every complete SSE event from `buffer` and return the incomplete trailing fragment.
 * Handles both LF (`\n\n`) and CRLF (`\r\n\r\n`) boundaries as well as multi-line `data:` blocks.
 */
export function parseSseBuffer(buffer: string): { events: RawSseEvent[]; remainder: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";
  const events: RawSseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? "" : line.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") event = value;
      else if (field === "data") dataLines.push(value);
    }
    if (dataLines.length > 0) {
      events.push({ event, data: dataLines.join("\n") });
    }
  }

  return { events, remainder };
}

/** Decode a raw SSE event from `ask_ai` into a typed stream event, or null if malformed/unknown. */
export function decodeAskAIEvent(raw: RawSseEvent): AskAIStreamEvent | null {
  try {
    const payload = JSON.parse(raw.data) as Record<string, unknown>;
    if (!payload || typeof payload !== "object") return null;

    if (raw.event === "sources" && Array.isArray(payload.sources)) {
      return {
        type: "sources",
        sources: payload.sources as Source[],
        ...(Array.isArray(payload.related_documents)
          ? { related_documents: payload.related_documents as WebClipRelatedDocument[] }
          : {}),
      };
    }
    if (raw.event === "delta" && typeof payload.text === "string") {
      return { type: "delta", text: payload.text };
    }
    if (raw.event === "done" && payload.conversation && typeof payload.conversation === "object") {
      return { type: "done", conversation: payload.conversation as AIConversationData };
    }
    if (raw.event === "error" && typeof payload.error === "string") {
      return { type: "error", error: payload.error };
    }
    return null;
  } catch {
    return null;
  }
}
