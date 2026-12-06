import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeChatSseStream,
  decodeAskDocumentSseEvent,
  decodeChatSseEvent,
  parseSseBuffer,
  streamAskDocument,
  streamChatWithContent,
} from './sse';
import { isApiError, storage } from './client';
import type { AskDocumentSseEvent, ChatSseEvent } from '../types/api';
import { installChromeMock } from '../../test/chromeMock';

function makeStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(chunks[index++]);
      } else {
        controller.close();
      }
    },
  });
}

describe('SSE parser and streaming chat client', () => {
  beforeEach(() => {
    installChromeMock();
  });

  it('parses LF, CRLF, comments, multi-line data, and partial remainders', () => {
    const raw =
      ': keep-alive\r\n\r\n' +
      'event: related\r\ndata: {"related_documents":[],"web_clip_id":7,"is_new_clip":false}\r\n\r\n' +
      'event: delta\ndata: {"text":"Hello "}\n\n' +
      'event: delta\ndata: {"text":"part';

    const { events, remainder } = parseSseBuffer(raw);
    expect(events).toHaveLength(2);
    expect(events[0].event).toBe('related');
    expect(events[1]).toEqual({ event: 'delta', data: '{"text":"Hello "}' });
    expect(remainder).toBe('event: delta\ndata: {"text":"part');
  });

  it('decodes related, delta, done, and error events and rejects malformed data', () => {
    expect(
      decodeChatSseEvent({
        event: 'related',
        data: JSON.stringify({
          related_documents: [{ id: 1, title: 'Paper A', similarity_score: 0.91, best_page: 4, excerpt: 'x' }],
          web_clip_id: 12,
          is_new_clip: true,
        }),
      })
    ).toEqual({
      type: 'related',
      related_documents: [{ id: 1, title: 'Paper A', similarity_score: 0.91, best_page: 4, excerpt: 'x' }],
      web_clip_id: 12,
      is_new_clip: true,
    });

    expect(decodeChatSseEvent({ event: 'delta', data: '{"text":"token"}' })).toEqual({
      type: 'delta',
      text: 'token',
    });

    expect(
      decodeChatSseEvent({
        event: 'done',
        data: JSON.stringify({
          conversation_id: 99,
          web_clip_id: null,
          related_documents: [],
          is_new_clip: false,
          ai_response: 'Full answer',
        }),
      })
    ).toEqual({
      type: 'done',
      conversation_id: 99,
      web_clip_id: null,
      related_documents: [],
      is_new_clip: false,
      ai_response: 'Full answer',
    });

    expect(
      decodeChatSseEvent({
        event: 'error',
        data: JSON.stringify({ error: 'AI paused', code: 'ai_unavailable' }),
      })
    ).toEqual({
      type: 'error',
      error: 'AI paused',
      code: 'ai_unavailable',
    });

    expect(decodeChatSseEvent({ event: 'delta', data: '{not-json' })).toBeNull();
    expect(decodeChatSseEvent({ event: 'unknown', data: '{}' })).toBeNull();
  });

  it('handles split multi-byte UTF-8 characters across ReadableStream chunks', async () => {
    const encoder = new TextEncoder();
    const fullBytes = encoder.encode(
      'event: delta\ndata: {"text":"café — résumé"}\n\n' +
        'event: done\ndata: {"conversation_id":1,"web_clip_id":2,"related_documents":[],"is_new_clip":false,"ai_response":"café — résumé"}\n\n'
    );

    // Split right in the middle of a multi-byte UTF-8 sequence (em-dash / é)
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < fullBytes.length; i += 7) {
      chunks.push(fullBytes.slice(i, i + 7));
    }

    const received: ChatSseEvent[] = [];
    await consumeChatSseStream(makeStream(chunks), (ev) => received.push(ev));

    expect(received).toHaveLength(2);
    expect(received[0]).toEqual({ type: 'delta', text: 'café — résumé' });
    expect(received[1]).toMatchObject({ type: 'done', ai_response: 'café — résumé' });
  });

  it('cancels the stream reader cleanly when AbortSignal fires', async () => {
    const encoder = new TextEncoder();
    const controller = new AbortController();
    let cancelled = false;

    const stream = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(encoder.encode('event: delta\ndata: {"text":"first"}\n\n'));
      },
      cancel() {
        cancelled = true;
      },
    });

    const received: ChatSseEvent[] = [];
    const promise = consumeChatSseStream(
      stream,
      (ev) => {
        received.push(ev);
        controller.abort();
      },
      controller.signal
    );

    try {
      await promise;
      expect.unreachable('should have aborted');
    } catch (err) {
      expect(isApiError(err)).toBe(true);
      if (isApiError(err)) {
        expect(err.code).toBe('aborted');
      }
    }

    expect(received).toEqual([{ type: 'delta', text: 'first' }]);
    expect(cancelled).toBe(true);
  });

  it('posts stream=true with Accept: text/event-stream via streamChatWithContent', async () => {
    await storage.setAuth('pp_ext_stream', null);
    const encoder = new TextEncoder();
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        makeStream([
          encoder.encode(
            'event: related\ndata: {"related_documents":[],"web_clip_id":null,"is_new_clip":false}\n\n'
          ),
          encoder.encode('event: delta\ndata: {"text":"Answer"}\n\n'),
          encoder.encode(
            'event: done\ndata: {"conversation_id":null,"web_clip_id":null,"related_documents":[],"is_new_clip":false,"ai_response":"Answer"}\n\n'
          ),
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const events: ChatSseEvent[] = [];
    await streamChatWithContent(
      { url: 'https://example.com', title: 'Ex', content: 'Body', query: 'Summarize', save_clip: false },
      { onEvent: (ev) => events.push(ev) }
    );

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(new Headers(init.headers).get('Accept')).toBe('text/event-stream');
    expect(new Headers(init.headers).get('Authorization')).toBe('Token pp_ext_stream');
    expect(JSON.parse(String(init.body))).toMatchObject({ stream: true, save_clip: false });
    expect(events.map((e) => e.type)).toEqual(['related', 'delta', 'done']);
  });

  it('forwards sources on chat_with_content related and done SSE events', () => {
    const sources = [{ index: 1, page: null, text: 'Article excerpt from final section.' }];

    expect(
      decodeChatSseEvent({
        event: 'related',
        data: JSON.stringify({
          related_documents: [],
          sources,
          web_clip_id: 15,
          is_new_clip: false,
        }),
      })
    ).toEqual({
      type: 'related',
      related_documents: [],
      sources,
      web_clip_id: 15,
      is_new_clip: false,
    });

    expect(
      decodeChatSseEvent({
        event: 'done',
        data: JSON.stringify({
          conversation_id: 88,
          web_clip_id: 15,
          related_documents: [],
          sources,
          is_new_clip: false,
          ai_response: 'Cited answer [1].',
        }),
      })
    ).toEqual({
      type: 'done',
      conversation_id: 88,
      web_clip_id: 15,
      related_documents: [],
      sources,
      is_new_clip: false,
      ai_response: 'Cited answer [1].',
    });
  });

  it('decodes ask_ai SSE events and streams via streamAskDocument', async () => {
    await storage.setAuth('pp_ext_ask_doc', null);

    expect(
      decodeAskDocumentSseEvent({
        event: 'sources',
        data: JSON.stringify({
          sources: [{ index: 1, page: 4, text: 'GameNGen runs at 20 FPS.' }],
          related_documents: [
            { id: 9, title: 'World Models', similarity_score: 0.84, best_page: 2, excerpt: 'Latent rollout.' },
          ],
        }),
      })
    ).toEqual({
      type: 'sources',
      sources: [{ index: 1, page: 4, text: 'GameNGen runs at 20 FPS.' }],
      related_documents: [
        { id: 9, title: 'World Models', similarity_score: 0.84, best_page: 2, excerpt: 'Latent rollout.' },
      ],
    });

    expect(decodeAskDocumentSseEvent({ event: 'done', data: '{"conversation":null}' })).toBeNull();

    const encoder = new TextEncoder();
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        makeStream([
          encoder.encode(
            'event: sources\ndata: {"sources":[{"index":1,"page":4,"text":"20 FPS"}],"related_documents":[]}\n\n'
          ),
          encoder.encode('event: delta\ndata: {"text":"Runs at 20 FPS [1]."}\n\n'),
          encoder.encode(
            'event: done\ndata: {"conversation":{"id":301,"user_question":"FPS?","ai_response":"Runs at 20 FPS [1].","cited_text":"","sources":[{"index":1,"page":4,"text":"20 FPS"}],"related_documents":[],"ai_model":"deepseek","token_count":30,"created_at":"2026-12-06T12:00:00Z"}}\n\n'
          ),
        ]),
        { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const events: AskDocumentSseEvent[] = [];
    await streamAskDocument(
      { document_id: 77, query: 'FPS?', include_history: true, include_library: true },
      { onEvent: (ev) => events.push(ev) }
    );

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/library\/ai-conversations\/ask_ai\/$/);
    expect(new Headers(init.headers).get('Accept')).toBe('text/event-stream');
    expect(JSON.parse(String(init.body))).toMatchObject({
      document_id: 77,
      query: 'FPS?',
      include_library: true,
      stream: true,
    });
    expect(events.map((e) => e.type)).toEqual(['sources', 'delta', 'done']);
    expect(events[2]).toMatchObject({
      type: 'done',
      conversation: { id: 301, ai_response: 'Runs at 20 FPS [1].' },
    });
  });
});
