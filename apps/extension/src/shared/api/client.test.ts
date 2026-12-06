import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  apiFetch,
  authApi,
  isApiError,
  libraryApi,
  parseRetryAfter,
  storage,
  STORAGE_KEYS,
} from './client';
import { installChromeMock } from '../../test/chromeMock';

function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {}
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

describe('native fetch apiClient', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    installChromeMock();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('attaches Authorization: Token from chrome.storage.local', async () => {
    await storage.setAuth('pp_ext_live_token', { id: 1, username: 'alice', email: 'a@example.com' });
    fetchMock.mockResolvedValueOnce(jsonResponse({ ok: true }));

    const data = await apiFetch<{ ok: boolean }>('/library/index/');
    expect(data).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/api\/v1\/library\/index\/$/);
    expect(new Headers(init.headers).get('Authorization')).toBe('Token pp_ext_live_token');
  });

  it('clears stored auth on 401 ONLY when the rejected request used the stored token', async () => {
    await storage.setAuth('pp_ext_good_token', { id: 1, username: 'alice', email: 'a@example.com' });

    // A rejected validation attempt with a DIFFERENT token must NOT wipe the stored session
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Invalid token.' }, { status: 401 }));
    await expect(authApi.connectWithToken('pp_ext_wrong_token')).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    expect(await storage.getToken()).toBe('pp_ext_good_token');

    // A 401 using the stored token MUST clear local auth
    fetchMock.mockResolvedValueOnce(jsonResponse({ detail: 'Token revoked.' }, { status: 401 }));
    await expect(apiFetch('/accounts/me/')).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
    });
    expect(await storage.getToken()).toBeNull();
    expect(await storage.getStoredUser()).toBeNull();
  });

  it('parses structured 429 quota_exceeded and Retry-After headers', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          detail: "You've used all 25 of today's AI questions.",
          code: 'quota_exceeded',
          quota: 'ai_questions',
          limit: 25,
          used: 25,
          resets_at: '2026-12-06T00:00:00Z',
        },
        { status: 429, headers: { 'Retry-After': '3600' } }
      )
    );

    try {
      await apiFetch('/library/ai-conversations/chat_with_content/', { method: 'POST', body: {} });
      expect.unreachable('should have thrown ApiError');
    } catch (err) {
      expect(isApiError(err)).toBe(true);
      const apiErr = err as ApiError;
      expect(apiErr.status).toBe(429);
      expect(apiErr.code).toBe('quota_exceeded');
      expect(apiErr.quota).toBe('ai_questions');
      expect(apiErr.limit).toBe(25);
      expect(apiErr.used).toBe(25);
      expect(apiErr.resetsAt).toBe('2026-12-06T00:00:00Z');
      expect(apiErr.retryAfterSeconds).toBe(3600);
    }
  });

  it('parses 503 ai_unavailable, uploads_paused, and 429 throttled responses', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { detail: 'AI is paused for today.', code: 'ai_unavailable', reason: 'budget' },
        { status: 503 }
      )
    );
    await expect(apiFetch('/test')).rejects.toMatchObject({
      status: 503,
      code: 'ai_unavailable',
      reason: 'budget',
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { detail: 'Uploads are paused.', code: 'uploads_paused', reason: 'disabled' },
        { status: 503 }
      )
    );
    await expect(apiFetch('/test')).rejects.toMatchObject({
      status: 503,
      code: 'uploads_paused',
      reason: 'disabled',
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        { detail: 'Slow down.', code: 'throttled', retry_after: 42 },
        { status: 429 }
      )
    );
    await expect(apiFetch('/test')).rejects.toMatchObject({
      status: 429,
      code: 'throttled',
      retryAfterSeconds: 42,
    });
  });

  it('preserves FormData bodies without forcing Content-Type: application/json', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 9, title: 'paper.pdf' }, { status: 201 }));
    const fd = new FormData();
    fd.append('title', 'Test Paper');

    await apiFetch('/library/documents/', { method: 'POST', body: fd });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.body).toBe(fd);
    expect(new Headers(init.headers).has('Content-Type')).toBe(false);
  });

  it('maps network errors and AbortError into typed ApiErrors', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiFetch('/accounts/me/')).rejects.toMatchObject({
      status: 0,
      code: 'network',
    });

    const controller = new AbortController();
    controller.abort();
    fetchMock.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'));
    await expect(apiFetch('/accounts/me/', { signal: controller.signal })).rejects.toMatchObject({
      status: 0,
      code: 'aborted',
    });
  });

  it('disconnects cleanly and clears local storage even if the server fails', async () => {
    await chrome.storage.local.set({
      [STORAGE_KEYS.TOKEN]: 'pp_ext_old',
      [STORAGE_KEYS.USER]: { id: 1, username: 'alice', email: 'a@example.com' },
      access: 'legacy-jwt',
    });
    fetchMock.mockRejectedValueOnce(new TypeError('Offline'));

    await authApi.disconnect();
    expect(await storage.getToken()).toBeNull();
    expect(await storage.getStoredUser()).toBeNull();
    const raw = await chrome.storage.local.get(['access']);
    expect(raw.access).toBeUndefined();
  });

  it('parses Retry-After seconds and HTTP-date values', () => {
    expect(parseRetryAfter('120')).toBe(120);
    expect(parseRetryAfter('0')).toBe(0);
    expect(parseRetryAfter('')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();

    const futureDate = new Date(Date.now() + 60_000).toUTCString();
    const parsed = parseRetryAfter(futureDate);
    expect(parsed).toBeDefined();
    expect(parsed!).toBeGreaterThanOrEqual(55);
    expect(parsed!).toBeLessThanOrEqual(65);
  });

  it('fetches document chat history (plain array or paginated) and clears conversations', async () => {
    await storage.setAuth('pp_ext_doc_token', null);

    fetchMock.mockResolvedValueOnce(
      jsonResponse([
        {
          id: 5,
          user_question: 'What is the loss function?',
          ai_response: 'Cross-entropy [1].',
          cited_text: '',
          sources: [{ index: 1, page: 3, text: 'We minimize cross-entropy loss.' }],
          related_documents: [],
          ai_model: 'deepseek',
          token_count: 42,
          created_at: '2026-12-06T10:00:00Z',
        },
      ])
    );

    const rows = await libraryApi.getDocumentChatHistory(19);
    expect(rows).toHaveLength(1);
    expect(rows[0].sources).toEqual([{ index: 1, page: 3, text: 'We minimize cross-entropy loss.' }]);
    const [histUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(histUrl).toMatch(/\/api\/v1\/library\/ai-conversations\/\?document=19$/);

    fetchMock.mockResolvedValueOnce(jsonResponse({ deleted: 3 }));
    const cleared = await libraryApi.clearConversation({ document_id: 19 });
    expect(cleared).toEqual({ deleted: 3 });
    const [clearUrl, clearInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(clearUrl).toMatch(/\/api\/v1\/library\/ai-conversations\/clear\/$/);
    expect(clearInit.method).toBe('POST');
    expect(JSON.parse(String(clearInit.body))).toEqual({ document_id: 19 });

    fetchMock.mockResolvedValueOnce(jsonResponse({ deleted: 2 }));
    const clearedClip = await libraryApi.clearConversation({ web_clip_id: 44 });
    expect(clearedClip).toEqual({ deleted: 2 });
    const [, clipClearInit] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect(JSON.parse(String(clipClearInit.body))).toEqual({ web_clip_id: 44 });
  });

  it('defaults inPagePillMode to academic_only and preserves explicit preferences', async () => {
    expect(await storage.getPillMode()).toBe('academic_only');
    await storage.setPillMode('papers_and_articles');
    expect(await storage.getPillMode()).toBe('papers_and_articles');
    await storage.setPillMode('off');
    expect(await storage.getPillMode()).toBe('off');
  });

  it('calls lookupOpenAccess, createFolder, moveDocument, and parses requires_confirmation 403', async () => {
    await storage.setAuth('pp_ext_oa', null);

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        found: true,
        doi: '10.1038/s41586-021-03819-2',
        pdf_url: 'https://arxiv.org/pdf/2103.00020.pdf',
        source: 'arXiv',
      })
    );
    const oa = await libraryApi.lookupOpenAccess('10.1038/s41586-021-03819-2');
    expect(oa.found).toBe(true);
    expect(oa.source).toBe('arXiv');
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/library/open-access/?doi=10.1038%2Fs41586-021-03819-2'
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 12, name: 'AI Agents', parent: null }, { status: 201 }));
    const created = await libraryApi.createFolder('  AI Agents  ');
    expect(created).toEqual({ id: 12, name: 'AI Agents', parent: null });
    expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))).toEqual({
      name: 'AI Agents',
      parent: null,
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          requires_confirmation: true,
          share_count: 1,
          message: 'Moving this will unshare it. Add ?confirm_unshare=true to proceed.',
        },
        { status: 403 }
      )
    );
    await expect(libraryApi.moveDocument(7, 12)).rejects.toMatchObject({
      status: 403,
      code: 'requires_confirmation',
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 7, title: 'Paper', folder: 12, processing_status: 'completed' }));
    const moved = await libraryApi.moveDocument(7, 12, { confirmUnshare: true });
    expect(moved.folder).toBe(12);
    expect(String(fetchMock.mock.calls[3][0])).toMatch(/\/library\/documents\/7\/\?confirm_unshare=true$/);
  });
});
