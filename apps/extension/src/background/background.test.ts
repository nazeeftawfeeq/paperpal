import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installChromeMock } from '../test/chromeMock';
import { storage } from '../shared/api/client';
import {
  CACHE_TTL_MS,
  getCachedLibraryIndex,
  getCachedUsage,
  invalidateAllCaches,
} from './libraryCache';
import {
  classifyUrlQuick,
  clearTabState,
  showActionFeedback,
  updateTabFromUrl,
} from './tabState';
import {
  configureSidePanelBehavior,
  consumePendingIntent,
  CONTEXT_MENU_IDS,
  handleContextMenuClick,
  handleExternalMessage,
  handleInternalMessage,
  handleQuickSaveActiveTab,
  registerContextMenus,
} from './index';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('libraryCache', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    installChromeMock();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await invalidateAllCaches();
  });

  it('caches /library/index/ in chrome.storage.session for 60 s and isolates across accounts', async () => {
    await storage.setAuth('pp_ext_user_a_token', { id: 1, username: 'alice', email: 'a@x.com' });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ generated_at: '2026-12-05T00:00:00Z', folders: [], documents: [], web_clips: [] })
    );

    const first = await getCachedLibraryIndex({ now: 1_000 });
    const second = await getCachedLibraryIndex({ now: 1_000 + CACHE_TTL_MS - 1 });
    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Switching token must miss the previous account's cache
    await storage.setAuth('pp_ext_user_b_token', { id: 2, username: 'bob', email: 'b@x.com' });
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        generated_at: '2026-12-05T00:01:00Z',
        folders: [{ id: 5, name: 'Bob', parent: null, my_role: 'owner', is_shared: false, owner_name: null, created_at: null }],
        documents: [],
        web_clips: [],
      })
    );
    const bobIndex = await getCachedLibraryIndex({ now: 1_500 });
    expect(bobIndex.folders).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('coalesces concurrent usage fetches and honors explicit invalidation', async () => {
    await storage.setAuth('pp_ext_user_a_token', null);
    const makeUsageResponse = () =>
      jsonResponse({
        date: '2026-12-05',
        resets_at: '2026-12-06T00:00:00Z',
        exempt: false,
        shared_pool: false,
        ai: { enabled: true, reason: null, message: null },
        uploads: { enabled: true, reason: null, message: null },
        quotas: {
          ai_questions: { used: 3, limit: 25, remaining: 22, period: 'day' },
          voice: { used: 0, limit: 10, remaining: 10, period: 'day' },
          clips: { used: 1, limit: 20, remaining: 19, period: 'day' },
          documents: { used: 4, limit: 50, remaining: 46, period: 'total' },
          storage: { used: 1000, limit: 5000000, remaining: 4999000, period: 'total', unit: 'bytes' },
          ocr_pages: { used: 0, limit: 200, remaining: 200, period: 'total' },
        },
        limits: {
          max_upload_mb: 25,
          max_bulk_files: 20,
          max_bulk_mb: 90,
          max_pages_per_doc: 100,
          max_query_chars: 2000,
          max_voice_seconds: 30,
          max_voice_mb: 1,
        },
      });
    fetchMock.mockImplementation(() => Promise.resolve(makeUsageResponse()));

    const [u1, u2] = await Promise.all([getCachedUsage(), getCachedUsage()]);
    expect(u1.quotas.ai_questions.used).toBe(3);
    expect(u2.quotas.ai_questions.used).toBe(3);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await invalidateAllCaches();
    await getCachedUsage();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('tabState & dynamic toolbar badge', () => {
  beforeEach(() => {
    installChromeMock();
    vi.useFakeTimers();
  });

  afterEach(() => {
    clearTabState(10);
    clearTabState(11);
    vi.useRealTimers();
  });

  it('classifies PDFs, academic paper platforms, general web, and restricted URLs', () => {
    expect(classifyUrlQuick('https://arxiv.org/pdf/2408.14837')).toBe('direct_pdf');
    expect(classifyUrlQuick('https://example.org/paper.pdf?download=1')).toBe('direct_pdf');
    expect(classifyUrlQuick('https://arxiv.org/abs/2408.14837')).toBe('academic_paper');
    expect(classifyUrlQuick('https://pubmed.ncbi.nlm.nih.gov/38123456/')).toBe('academic_paper');
    expect(classifyUrlQuick('https://openreview.net/forum?id=abc123')).toBe('academic_paper');
    expect(classifyUrlQuick('https://www.nature.com/articles/s41586-024-00001-1')).toBe('academic_paper');
    expect(classifyUrlQuick('https://lilianweng.github.io/posts/2023-06-23-agent/')).toBe('general_web');
    expect(classifyUrlQuick('chrome://extensions/')).toBe('restricted');
    expect(classifyUrlQuick(undefined)).toBe('restricted');
  });

  it('sets PDF badge on academic papers and restores it after transient quick-save feedback', async () => {
    await updateTabFromUrl(10, 'https://arxiv.org/abs/2408.14837');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 10, text: 'PDF' });

    await showActionFeedback(10, 'saving');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 10, text: '…' });

    await showActionFeedback(10, 'saved');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 10, text: '✓' });

    // After 2500 ms, badge restores to PDF
    await vi.advanceTimersByTimeAsync(2500);
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 10, text: 'PDF' });

    // Navigating away clears the badge
    await updateTabFromUrl(10, 'https://example.com/blog');
    expect(chrome.action.setBadgeText).toHaveBeenLastCalledWith({ tabId: 10, text: '' });
  });
});

describe('background service worker handlers', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(async () => {
    mockChrome = installChromeMock();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await invalidateAllCaches();
  });

  it('configures sidePanel openPanelOnActionClick and registers 3 context menus', async () => {
    await configureSidePanelBehavior();
    expect(mockChrome.sidePanel.setPanelBehavior).toHaveBeenCalledWith({
      openPanelOnActionClick: true,
    });

    await registerContextMenus();
    expect(mockChrome.contextMenus.removeAll).toHaveBeenCalledTimes(1);
    expect(mockChrome.contextMenus.create).toHaveBeenCalledTimes(3);
    const ids = mockChrome.contextMenus.create.mock.calls.map((c: unknown[]) => (c[0] as { id: string }).id);
    expect(ids).toEqual([
      CONTEXT_MENU_IDS.ASK_SELECTION,
      CONTEXT_MENU_IDS.SEARCH_SELECTION,
      CONTEXT_MENU_IDS.SAVE_PAGE,
    ]);
  });

  it('opens side panel synchronously on context menu click and stores consumable intent', async () => {
    handleContextMenuClick(
      {
        menuItemId: CONTEXT_MENU_IDS.ASK_SELECTION,
        selectionText: '  attention is all you need  ',
        pageUrl: 'https://arxiv.org/abs/1706.03762',
        editable: false,
      } as chrome.contextMenus.OnClickData,
      { id: 42, windowId: 7, url: 'https://arxiv.org/abs/1706.03762' } as chrome.tabs.Tab
    );

    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 7 });

    // Wait a microtask for session storage write
    await Promise.resolve();
    const intent = await consumePendingIntent();
    expect(intent).toMatchObject({
      type: 'ask_selection',
      text: 'attention is all you need',
      pageUrl: 'https://arxiv.org/abs/1706.03762',
      tabId: 42,
    });

    // Consuming a second time returns null
    expect(await consumePendingIntent()).toBeNull();
  });

  it('validates origin on external messages and invalidates cache on token handoff', async () => {
    const rejected = await handleExternalMessage(
      { type: 'PAPERPAL_EXTENSION_PING' },
      { origin: 'https://evil.example' } as chrome.runtime.MessageSender
    );
    expect(rejected).toEqual({ ok: false, error: 'Unauthorized origin.' });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: 3, username: 'researcher', email: 'r@example.com' })
    );
    const connected = await handleExternalMessage(
      { type: 'PAPERPAL_EXTENSION_TOKEN', token: 'pp_ext_new_token' },
      { origin: 'http://localhost:5173' } as chrome.runtime.MessageSender
    );
    expect(connected).toEqual({ ok: true });
    expect(await storage.getToken()).toBe('pp_ext_new_token');

    const ping = await handleExternalMessage(
      { type: 'PAPERPAL_EXTENSION_PING' },
      { origin: 'http://localhost:5173' } as chrome.runtime.MessageSender
    );
    expect(ping).toEqual({ ok: true, connected: true });

    // Disconnect with non-matching prefix preserves current token
    await handleExternalMessage(
      { type: 'PAPERPAL_EXTENSION_DISCONNECT', tokenPrefix: 'pp_ext_other' },
      { origin: 'http://localhost:5173' } as chrome.runtime.MessageSender
    );
    expect(await storage.getToken()).toBe('pp_ext_new_token');

    // Disconnect with matching prefix clears local token
    await handleExternalMessage(
      { type: 'PAPERPAL_EXTENSION_DISCONNECT', tokenPrefix: 'pp_ext_new' },
      { origin: 'http://localhost:5173' } as chrome.runtime.MessageSender
    );
    expect(await storage.getToken()).toBeNull();
  });

  it('opens the side panel in the sender window for the web app, and only for it', async () => {
    mockChrome.sidePanel.open.mockClear();
    const rejected = await handleExternalMessage(
      { type: 'PAPERPAL_OPEN_SIDE_PANEL' },
      { origin: 'https://evil.example', tab: { id: 3, windowId: 9 } } as chrome.runtime.MessageSender
    );
    expect(rejected).toEqual({ ok: false, error: 'Unauthorized origin.' });
    expect(mockChrome.sidePanel.open).not.toHaveBeenCalled();

    const pending = handleExternalMessage(
      { type: 'PAPERPAL_OPEN_SIDE_PANEL' },
      { origin: 'http://localhost:5173', tab: { id: 3, windowId: 9 } } as chrome.runtime.MessageSender
    );
    // Called synchronously, before the handler awaits anything (Chrome's user-action rule).
    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 9 });
    expect(await pending).toEqual({ ok: true });

    mockChrome.sidePanel.open.mockRejectedValueOnce(
      new Error('`sidePanel.open()` may only be called in response to a user gesture.')
    );
    const refused = await handleExternalMessage(
      { type: 'PAPERPAL_OPEN_SIDE_PANEL' },
      { origin: 'http://localhost:5173', tab: { id: 3, windowId: 9 } } as chrome.runtime.MessageSender
    );
    expect(refused).toEqual({
      ok: false,
      error: '`sidePanel.open()` may only be called in response to a user gesture.',
    });

    const noTab = await handleExternalMessage(
      { type: 'PAPERPAL_OPEN_SIDE_PANEL' },
      { origin: 'http://localhost:5173' } as chrome.runtime.MessageSender
    );
    expect(noTab.ok).toBe(false);
  });

  it('computes getLibraryStats from cached /library/index/ without downloading full clips', async () => {
    await storage.setAuth('pp_ext_stats', null);
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        generated_at: '2026-12-05T00:00:00Z',
        folders: [],
        documents: [{ id: 1 }, { id: 2 }],
        web_clips: [{ id: 10 }],
      })
    );

    const res = await handleInternalMessage(
      { action: 'getLibraryStats' },
      {} as chrome.runtime.MessageSender
    );
    expect(res).toEqual({
      success: true,
      data: { document_count: 2, web_clip_count: 1 },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/library\/index\/$/);
  });

  it('normalizes camelCase citation fields to snake_case before calling backend', async () => {
    await storage.setAuth('pp_ext_cite', null);
    fetchMock.mockResolvedValueOnce(jsonResponse({ citation: 'Doe (2025).', style: 'apa' }));

    const res = await handleInternalMessage(
      {
        action: 'generateCitation',
        data: {
          url: 'https://example.com/post',
          title: 'Post',
          author: 'Jane Doe',
          publicationDate: '2025-05-01',
          accessDate: '2026-12-05',
          style: 'apa',
        },
      },
      {} as chrome.runtime.MessageSender
    );

    expect(res).toEqual({ success: true, data: { citation: 'Doe (2025).', style: 'apa' } });
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.publication_date).toBe('2025-05-01');
    expect(body.access_date).toBe('2026-12-05');
  });

  it('injects bundled extract script programmatically and executes quick-save with badge feedback', async () => {
    await storage.setAuth('pp_ext_save', null);
    await storage.setLastFolderId(4);

    mockChrome.tabs.get.mockResolvedValueOnce({
      id: 99,
      url: 'https://lilianweng.github.io/posts/agents/',
    } as chrome.tabs.Tab);

    // First sendMessage rejects (script not yet injected); after executeScript, second succeeds
    mockChrome.tabs.sendMessage
      .mockRejectedValueOnce(new Error('Could not establish connection'))
      .mockResolvedValueOnce({
        success: true,
        data: {
          pageKind: 'article',
          url: 'https://lilianweng.github.io/posts/agents/',
          canonicalUrl: 'https://lilianweng.github.io/posts/agents/',
          title: 'LLM Powered Autonomous Agents',
          content: 'Agent architecture details.',
          contentMarkdown: '# Agents',
          excerpt: 'Overview of LLM agents.',
          readingTimeMinutes: 12,
          selection: '',
          pdfUrl: null,
          metadata: {
            author: 'Lilian Weng',
            domain: 'lilianweng.github.io',
            siteName: "Lil'Log",
            publishedDate: '2023-06-23',
          },
        },
      });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ id: 55, title: 'LLM Powered Autonomous Agents', processing_status: 'pending' }, 201)
    );

    const res = await handleQuickSaveActiveTab(99);
    expect(res).toMatchObject({ success: true, data: { id: 55 } });
    expect(mockChrome.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 99 },
      files: [expect.stringContaining('extract')],
    });
    expect(mockChrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 99, text: '…' });
    expect(mockChrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 99, text: '✓' });

    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    expect(body.folder).toBe(4);
    expect(body.site_name).toBe("Lil'Log");
  });

  it('quick-saves a direct PDF tab without injecting content scripts and checks duplicates', async () => {
    await storage.setAuth('pp_ext_pdf_save', null);
    await storage.setLastFolderId(11);

    mockChrome.tabs.get.mockResolvedValue({
      id: 105,
      url: 'https://arxiv.org/pdf/2408.14837.pdf',
      title: '2408.14837.pdf',
    } as chrome.tabs.Tab);

    // 1. getUsage (for max_upload_mb), 2. PDF fetch, 3. uploadDocument
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          limits: { max_upload_mb: 25 },
        })
      )
      .mockResolvedValueOnce(
        new Response(new TextEncoder().encode('%PDF-1.7\nbody\n%%EOF'), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({ id: 303, title: '2408.14837', processing_status: 'pending' }, 201)
      );

    const saveRes = await handleQuickSaveActiveTab(105);
    expect(saveRes).toMatchObject({ success: true, data: { id: 303 } });
    // Direct PDF tab must NOT attempt content script injection
    expect(mockChrome.scripting.executeScript).not.toHaveBeenCalled();
    expect(mockChrome.action.setBadgeText).toHaveBeenCalledWith({ tabId: 105, text: '✓' });

    // checkDuplicate uses cached /library/index/
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        generated_at: '2026-12-05T00:00:00Z',
        folders: [],
        documents: [
          {
            id: 303,
            title: '2408.14837',
            extracted_title: 'GameNGen',
            author: '',
            publication_year: 2024,
            journal: '',
            doi: '',
            url: 'https://arxiv.org/pdf/2408.14837.pdf',
            folder: 11,
            created_at: null,
            updated_at: null,
            my_role: 'owner',
            is_shared: false,
            owner_name: null,
            processing_status: 'completed',
            ai_skipped: false,
            processing_error: '',
            page_count: 10,
            size_bytes: 1000,
            last_read_at: null,
            last_read_page: null,
            annotation_count: 0,
            has_note: false,
          },
        ],
        web_clips: [],
      })
    );

    const dupRes = await handleInternalMessage(
      {
        action: 'checkDuplicate',
        data: { url: 'https://arxiv.org/abs/2408.14837v2', arxivId: '2408.14837v2' },
      },
      {} as chrome.runtime.MessageSender
    );
    expect(dupRes).toEqual({
      success: true,
      data: {
        kind: 'document',
        id: 303,
        title: 'GameNGen',
        folder: 11,
        matchedBy: 'arxiv',
      },
    });
  });
});
