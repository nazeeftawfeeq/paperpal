/**
 * ReadableStream line-buffered SSE (Server-Sent Events) parser & streaming client
 * for `POST /api/v1/library/ai-conversations/chat_with_content/`.
 *
 * Emits typed `related`, `delta`, `done`, and `error` events and supports clean
 * cancellation via `AbortSignal` (which closes the stream so the backend records
 * partial usage accurately).
 */
import { ApiError, apiFetchRaw } from './client';
import type { ChatSseEvent, ChatWithContentPayload, RelatedDocument } from '../types/api';

export interface RawSseEvent {
  event: string;
  data: string;
}

/**
 * Extract every complete SSE event from `buffer` and return the trailing incomplete fragment.
 * Handles both LF (`\n\n`) and CRLF (`\r\n\r\n`) boundaries, comments (`:`), and multi-line `data:` blocks.
 */
export function parseSseBuffer(buffer: string): { events: RawSseEvent[]; remainder: string } {
  const normalized = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';
  const events: RawSseEvent[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let event = 'message';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'event') {
        event = value;
      } else if (field === 'data') {
        dataLines.push(value);
      }
    }

    if (dataLines.length > 0) {
      events.push({ event, data: dataLines.join('\n') });
    }
  }

  return { events, remainder };
}

/**
 * Decode a raw SSE event from `chat_with_content` into a strongly typed `ChatSseEvent`.
 * Returns `null` for malformed JSON or unrecognized events.
 */
export function decodeChatSseEvent(raw: RawSseEvent): ChatSseEvent | null {
  try {
    const payload = JSON.parse(raw.data) as Record<string, unknown>;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }

    if (raw.event === 'related') {
      const related = Array.isArray(payload.related_documents)
        ? (payload.related_documents as RelatedDocument[])
        : [];
      const webClipId =
        typeof payload.web_clip_id === 'number' ? payload.web_clip_id : null;
      const isNewClip = Boolean(payload.is_new_clip);
      return {
        type: 'related',
        related_documents: related,
        web_clip_id: webClipId,
        is_new_clip: isNewClip,
      };
    }

    if (raw.event === 'delta' && typeof payload.text === 'string') {
      return {
        type: 'delta',
        text: payload.text,
      };
    }

    if (raw.event === 'done') {
      const conversationId =
        typeof payload.conversation_id === 'number' ? payload.conversation_id : null;
      const webClipId =
        typeof payload.web_clip_id === 'number' ? payload.web_clip_id : null;
      const related = Array.isArray(payload.related_documents)
        ? (payload.related_documents as RelatedDocument[])
        : [];
      const isNewClip = Boolean(payload.is_new_clip);
      const aiResponse =
        typeof payload.ai_response === 'string' ? payload.ai_response : '';
      return {
        type: 'done',
        conversation_id: conversationId,
        web_clip_id: webClipId,
        related_documents: related,
        is_new_clip: isNewClip,
        ai_response: aiResponse,
      };
    }

    if (raw.event === 'error' && typeof payload.error === 'string') {
      return {
        type: 'error',
        error: payload.error,
        code: typeof payload.code === 'string' ? payload.code : undefined,
      };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Consume a `ReadableStream<Uint8Array>` of SSE bytes, emitting decoded `ChatSseEvent`s
 * in order. Handles chunk-split UTF-8 code points and clean `AbortSignal` cancellation.
 */
export async function consumeChatSseStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ChatSseEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const onAbort = () => {
    void reader.cancel().catch(() => {});
  };

  if (signal) {
    if (signal.aborted) {
      await reader.cancel().catch(() => {});
      throw new ApiError({ status: 0, code: 'aborted', detail: 'Request cancelled.' });
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (signal?.aborted) {
        throw new ApiError({ status: 0, code: 'aborted', detail: 'Request cancelled.' });
      }
      if (done) {
        break;
      }
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        const { events, remainder } = parseSseBuffer(buffer);
        buffer = remainder;
        for (const raw of events) {
          const decoded = decodeChatSseEvent(raw);
          if (decoded) {
            onEvent(decoded);
          }
        }
      }
    }

    // Flush any remaining decoder bytes + trailing event lacking a final blank line
    buffer += decoder.decode();
    if (buffer.trim()) {
      const { events } = parseSseBuffer(`${buffer}\n\n`);
      for (const raw of events) {
        const decoded = decodeChatSseEvent(raw);
        if (decoded) {
          onEvent(decoded);
        }
      }
    }
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof ApiError && error.code === 'aborted') ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw new ApiError({ status: 0, code: 'aborted', detail: 'Request cancelled.' });
    }
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    reader.releaseLock();
  }
}

export interface StreamChatOptions {
  onEvent: (event: ChatSseEvent) => void;
  signal?: AbortSignal;
}

/**
 * Stream an answer from `POST /api/v1/library/ai-conversations/chat_with_content/`.
 */
export async function streamChatWithContent(
  payload: ChatWithContentPayload,
  options: StreamChatOptions
): Promise<void> {
  const response = await apiFetchRaw('/library/ai-conversations/chat_with_content/', {
    method: 'POST',
    headers: {
      Accept: 'text/event-stream',
    },
    body: {
      ...payload,
      stream: true,
    },
    signal: options.signal,
  });

  if (!response.body) {
    throw new ApiError({
      status: response.status,
      code: 'http_error',
      detail: 'Streaming response body was unavailable.',
    });
  }

  await consumeChatSseStream(response.body, options.onEvent, options.signal);
}
