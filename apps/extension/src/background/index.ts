/**
 * PaperPal Chrome Extension MV3 Background Service Worker.
 *
 * Responsibilities:
 * - Side-Panel-First action behavior (`openPanelOnActionClick: true`)
 * - 3 right-click context menus with `chrome.storage.session` intent handoff
 * - `quick-save` (`Alt+Shift+S`) keyboard command with toolbar badge feedback (`…` -> `✓` / `!`)
 * - `externally_connectable` token/disconnect/ping handoff from `/connect-extension`
 * - Session-cached `/library/index/` and `/accounts/usage/` (`libraryCache.ts`)
 * - Dynamic `PDF` toolbar badge (`tabState.ts`)
 * - On-demand programmatic content extraction via CRXJS `?script` asset
 */
import extractScript from '../content/extract?script';
import { extractArxivIdFromUrl } from '../extract/academicMeta';
import { findDuplicateInIndex } from '../extract/duplicateMatch';
import {
  aiApi,
  authApi,
  citationsApi,
  getApiErrorMessage,
  isApiError,
  LEGACY_AUTH_KEYS,
  libraryApi,
  storage,
} from '../shared/api/client';
import {
  base64ToBytes,
  DEFAULT_MAX_UPLOAD_MB,
  fetchPdfBytesWithCredentials,
  PdfCaptureError,
  uploadPdfBytes,
} from '../shared/api/pdfUpload';
import { isAllowedWebOrigin } from '../shared/config';
import type { CitationPayload, ClipFromWebPayload } from '../shared/types/api';
import type {
  AuthStatusData,
  CitationMetadata,
  DuplicateCheckRequest,
  ExtensionMessage,
  ExternalExtensionMessage,
  ExternalExtensionResponse,
  ExtractedPageData,
  MessageResponse,
  PendingSidePanelIntent,
  SavedItemNotice,
  SavePdfRequest,
} from '../shared/types/messages';
import {
  getCachedLibraryIndex,
  getCachedUsage,
  invalidateAllCaches,
  invalidateLibraryIndex,
} from './libraryCache';
import {
  classifyUrlQuick,
  clearTabState,
  getTabState,
  isRestrictedUrl,
  setTabClassification,
  showActionFeedback,
  updateTabFromUrl,
} from './tabState';

const EXTRACT_SCRIPT_FILE = extractScript.replace(/^\/+/, '');

export const CONTEXT_MENU_IDS = {
  ASK_SELECTION: 'paperpal-ask-selection',
  SEARCH_SELECTION: 'paperpal-search-selection',
  SAVE_PAGE: 'paperpal-save-page',
} as const;

export const PENDING_INTENT_SESSION_KEY = 'pp_pending_intent';
const PENDING_INTENT_MAX_AGE_MS = 60_000;

// ---------------------------------------------------------------------------
// Lifecycle & Side Panel / Context Menu setup
// ---------------------------------------------------------------------------

export async function configureSidePanelBehavior(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.sidePanel?.setPanelBehavior) return;
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore on older Chromium builds without setPanelBehavior
  }
}

export async function registerContextMenus(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.contextMenus) return;
  await new Promise<void>((resolve) => {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: CONTEXT_MENU_IDS.ASK_SELECTION,
        title: 'Ask PaperPal about selection',
        contexts: ['selection'],
      });
      chrome.contextMenus.create({
        id: CONTEXT_MENU_IDS.SEARCH_SELECTION,
        title: 'Search my library for selection',
        contexts: ['selection'],
      });
      chrome.contextMenus.create({
        id: CONTEXT_MENU_IDS.SAVE_PAGE,
        title: 'Save to PaperPal',
        contexts: ['page', 'link'],
      });
      resolve();
    });
  });
}

async function storePendingIntent(intent: PendingSidePanelIntent): Promise<void> {
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({ [PENDING_INTENT_SESSION_KEY]: intent });
    }
  } catch {
    // Ignore session storage errors
  }
  // Notify any already-open side panel immediately; ignore when panel is still booting.
  try {
    chrome.runtime.sendMessage({ type: 'PAPERPAL_PENDING_INTENT', intent }, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Panel not open yet — it will read PENDING_INTENT_SESSION_KEY on mount.
  }
}

export async function consumePendingIntent(): Promise<PendingSidePanelIntent | null> {
  try {
    if (!chrome.storage?.session) return null;
    const result = await chrome.storage.session.get([PENDING_INTENT_SESSION_KEY]);
    const intent = result[PENDING_INTENT_SESSION_KEY] as PendingSidePanelIntent | undefined;
    if (!intent) return null;
    await chrome.storage.session.remove([PENDING_INTENT_SESSION_KEY]);
    if (Date.now() - intent.createdAt > PENDING_INTENT_MAX_AGE_MS) {
      return null;
    }
    return intent;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Programmatic content script extraction
// ---------------------------------------------------------------------------

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensureExtractorInjected(tabId: number): Promise<void> {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: [EXTRACT_SCRIPT_FILE],
  });
}

function buildDirectPdfPageData(tab: chrome.tabs.Tab): ExtractedPageData {
  const url = tab.url || '';
  let domain = '';
  let fallbackTitle = 'Untitled PDF';
  try {
    const parsed = new URL(url);
    domain = parsed.hostname;
    const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    if (segment) {
      fallbackTitle = segment.replace(/\.pdf$/i, '') || fallbackTitle;
    }
  } catch {
    // Keep defaults
  }

  const cleanTabTitle = tab.title?.replace(/\.pdf$/i, '').trim();
  const title = cleanTabTitle && !/^https?:\/\//i.test(cleanTabTitle) ? cleanTabTitle : fallbackTitle;
  const arxivId = extractArxivIdFromUrl(url);

  return {
    pageKind: 'direct_pdf',
    url,
    canonicalUrl: url,
    title,
    content: '',
    contentMarkdown: '',
    excerpt: '',
    readingTimeMinutes: 0,
    selection: '',
    pdfUrl: url,
    metadata: {
      domain,
    },
    academic: arxivId
      ? {
          arxivId,
          pdfUrl: url,
        }
      : {
          pdfUrl: url,
        },
  };
}

export async function extractTabData(tabId?: number): Promise<ExtractedPageData> {
  let targetTab: chrome.tabs.Tab | undefined;
  if (typeof tabId === 'number') {
    targetTab = await chrome.tabs.get(tabId);
  } else {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTab = active;
  }

  if (!targetTab?.id) {
    throw new Error('No active tab available.');
  }
  if (isRestrictedUrl(targetTab.url)) {
    throw new Error('This page cannot be read by browser extensions.');
  }

  const resolvedTabId = targetTab.id;

  // Chrome's built-in PDF viewer does not permit content script injection; synthesize metadata directly.
  if (classifyUrlQuick(targetTab.url) === 'direct_pdf') {
    const directData = buildDirectPdfPageData(targetTab);
    await setTabClassification(resolvedTabId, {
      url: directData.url,
      pageKind: 'direct_pdf',
      pdfUrl: directData.pdfUrl,
    });
    return directData;
  }

  const trySendExtract = async (): Promise<MessageResponse<ExtractedPageData> | null> => {
    try {
      return (await chrome.tabs.sendMessage(resolvedTabId, {
        action: 'extractPageData',
      })) as MessageResponse<ExtractedPageData>;
    } catch {
      return null;
    }
  };

  let response = await trySendExtract();

  if (!response) {
    await ensureExtractorInjected(resolvedTabId);

    // CRXJS's production loader dynamically imports the module chunk, so retry briefly
    // until `extract.ts` registers its message listener.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await sleep(35);
      response = await trySendExtract();
      if (response) break;
    }
  }

  if (!response || !response.success) {
    throw new Error(
      response && !response.success
        ? response.error
        : 'Could not extract content from this page. Try reloading the tab.'
    );
  }

  await setTabClassification(resolvedTabId, {
    url: response.data.url,
    pageKind: response.data.pageKind,
    pdfUrl: response.data.pdfUrl,
  });

  return response.data;
}

// ---------------------------------------------------------------------------
// External message handler (`/connect-extension` and the library's extension button)
// ---------------------------------------------------------------------------

export async function handleExternalMessage(
  message: ExternalExtensionMessage | undefined,
  sender: chrome.runtime.MessageSender
): Promise<ExternalExtensionResponse> {
  if (!isAllowedWebOrigin(sender.origin || sender.url)) {
    return { ok: false, error: 'Unauthorized origin.' };
  }

  if (!message || typeof message !== 'object' || !('type' in message)) {
    return { ok: false, error: 'Invalid message.' };
  }

  switch (message.type) {
    case 'PAPERPAL_EXTENSION_PING': {
      const token = await storage.getToken();
      return { ok: true, connected: Boolean(token) };
    }

    case 'PAPERPAL_EXTENSION_TOKEN': {
      if (typeof message.token !== 'string' || !message.token.trim()) {
        return { ok: false, error: 'Missing extension token.' };
      }
      try {
        await authApi.connectWithToken(message.token);
        await invalidateAllCaches();
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: getApiErrorMessage(error, 'Could not verify the connection token.'),
        };
      }
    }

    case 'PAPERPAL_EXTENSION_DISCONNECT': {
      const current = await storage.getToken();
      if (!message.tokenPrefix || !current || current.startsWith(message.tokenPrefix)) {
        await storage.clearAuth();
        await invalidateAllCaches();
      }
      return { ok: true };
    }

    case 'PAPERPAL_OPEN_SIDE_PANEL': {
      const windowId = sender.tab?.windowId;
      if (typeof windowId !== 'number' || !chrome.sidePanel?.open) {
        return { ok: false, error: 'No window to open the side panel in.' };
      }
      try {
        // Called before this handler's first await: Chrome opens a side panel only while the
        // click that sent the message still counts as a user action.
        await chrome.sidePanel.open({ windowId });
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Could not open the side panel.',
        };
      }
    }

    default:
      return { ok: false, error: 'Unknown external message type.' };
  }
}

// ---------------------------------------------------------------------------
// Internal message handlers
// ---------------------------------------------------------------------------

async function handleGetAuthStatus(verify: boolean): Promise<MessageResponse<AuthStatusData>> {
  try {
    const [token, cachedUser] = await Promise.all([
      storage.getToken(),
      storage.getStoredUser(),
    ]);

    if (!token) {
      return {
        success: true,
        data: { isAuthenticated: false, user: null },
      };
    }

    if (!verify) {
      return {
        success: true,
        data: { isAuthenticated: true, user: cachedUser },
      };
    }

    try {
      const freshUser = await authApi.getCurrentUser();
      return {
        success: true,
        data: { isAuthenticated: true, user: freshUser },
      };
    } catch (error) {
      if (isApiError(error) && error.status === 401) {
        await invalidateAllCaches();
        return {
          success: true,
          data: { isAuthenticated: false, user: null, revoked: true },
        };
      }
      // Network/server outage: preserve local connection so transient issues don't sign out the user.
      return {
        success: true,
        data: { isAuthenticated: true, user: cachedUser, offline: true },
      };
    }
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to get auth status.'),
    };
  }
}

async function handleConnectWithToken(rawToken: string): Promise<MessageResponse<AuthStatusData>> {
  try {
    const user = await authApi.connectWithToken(rawToken);
    await invalidateAllCaches();
    return {
      success: true,
      data: { isAuthenticated: true, user },
    };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Invalid or revoked connection token.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

async function handleDisconnect(): Promise<MessageResponse<null>> {
  try {
    await authApi.disconnect();
    await invalidateAllCaches();
    return { success: true, data: null };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Disconnect failed.'),
    };
  }
}

function notifyItemSaved(item: SavedItemNotice): void {
  const payload = { type: 'PAPERPAL_LIBRARY_UPDATED' as const, item };
  try {
    chrome.runtime.sendMessage(payload, () => {
      void chrome.runtime.lastError;
    });
  } catch {
    // Side panel may not be open
  }
  if (typeof item.tabId === 'number' && chrome.tabs?.sendMessage) {
    try {
      const maybePromise = chrome.tabs.sendMessage(item.tabId, payload, () => {
        void chrome.runtime.lastError;
      }) as unknown;
      if (maybePromise && typeof (maybePromise as Promise<unknown>).catch === 'function') {
        void (maybePromise as Promise<unknown>).catch(() => {});
      }
    } catch {
      // Tab may not have savePill mounted (e.g. direct PDF or closed tab)
    }
  }
}

async function handleSaveArticle(
  payload: ClipFromWebPayload,
  tabId?: number
): Promise<MessageResponse> {
  try {
    const result = await libraryApi.clipFromWeb(payload);
    await invalidateAllCaches();
    notifyItemSaved({
      kind: 'article',
      id: result.id,
      title: result.title || payload.title,
      folder: result.folder ?? payload.folder ?? null,
      url: payload.url,
      tabId,
    });
    return { success: true, data: result };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to save article.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

async function resolveMaxUploadMb(): Promise<number> {
  try {
    const usage = await getCachedUsage();
    const limit = usage.limits?.max_upload_mb;
    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
      return limit;
    }
  } catch {
    // Fall back to default limit if usage endpoint is unreachable
  }
  return DEFAULT_MAX_UPLOAD_MB;
}

async function fetchPdfViaTabOrWorker(
  pdfUrl: string,
  maxUploadMb: number,
  tabId?: number
): Promise<{ bytes: Uint8Array; filename?: string }> {
  const maxBytes = Math.max(1, maxUploadMb) * 1024 * 1024;

  // Attempt tab-context fetch first when on a regular HTML page (preserves same-origin cookies + Referer)
  if (typeof tabId === 'number') {
    let tab: chrome.tabs.Tab | undefined;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      tab = undefined;
    }
    if (tab && !isRestrictedUrl(tab.url) && classifyUrlQuick(tab.url) !== 'direct_pdf') {
      const tryTabFetch = async (): Promise<
        MessageResponse<{ base64: string; byteLength: number; filename?: string }> | null
      > => {
        try {
          return (await chrome.tabs.sendMessage(tabId, {
            action: 'fetchPdfBytes',
            url: pdfUrl,
            maxBytes,
          })) as MessageResponse<{ base64: string; byteLength: number; filename?: string }>;
        } catch {
          return null;
        }
      };

      let tabResp = await tryTabFetch();
      if (!tabResp) {
        try {
          await ensureExtractorInjected(tabId);
          for (let i = 0; i < 6; i += 1) {
            await sleep(35);
            tabResp = await tryTabFetch();
            if (tabResp) break;
          }
        } catch {
          tabResp = null;
        }
      }

      if (tabResp?.success) {
        return {
          bytes: base64ToBytes(tabResp.data.base64),
          filename: tabResp.data.filename,
        };
      }
      if (tabResp && !tabResp.success && tabResp.code === 'file_too_large') {
        throw new PdfCaptureError('file_too_large', tabResp.error);
      }
      // For `cors_blocked` or `not_pdf`, fall through to service-worker fetch with host permissions
    }
  }

  return fetchPdfBytesWithCredentials(pdfUrl, maxUploadMb);
}

export async function handleSavePdf(
  request: SavePdfRequest,
  senderTabId?: number
): Promise<MessageResponse> {
  try {
    const maxUploadMb = await resolveMaxUploadMb();
    const effectiveFolderId =
      request.folderId !== undefined ? request.folderId : await storage.getLastFolderId();

    const { bytes, filename } = await fetchPdfViaTabOrWorker(
      request.pdfUrl,
      maxUploadMb,
      request.tabId ?? senderTabId
    );

    const uploaded = await uploadPdfBytes(
      bytes,
      {
        title: request.title,
        pageUrl: request.pageUrl,
        pdfUrl: request.pdfUrl,
        folderId: effectiveFolderId,
        author: request.author,
        academic: request.academic,
        headerFilename: filename,
      },
      { maxUploadMb }
    );

    await invalidateAllCaches();
    notifyItemSaved({
      kind: 'document',
      id: uploaded.id,
      title: uploaded.extracted_title || uploaded.title || request.title,
      folder: uploaded.folder ?? effectiveFolderId ?? null,
      url: request.pageUrl || request.pdfUrl,
      tabId: request.tabId ?? senderTabId,
    });
    return { success: true, data: uploaded };
  } catch (error) {
    if (error instanceof PdfCaptureError) {
      return {
        success: false,
        error: error.message,
        code: error.code,
      };
    }
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to save PDF.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

async function handleCheckDuplicate(query: DuplicateCheckRequest): Promise<MessageResponse> {
  try {
    const token = await storage.getToken();
    if (!token) {
      return { success: true, data: null };
    }
    const index = await getCachedLibraryIndex();
    const match = findDuplicateInIndex(query, index);
    return { success: true, data: match };
  } catch {
    // Non-fatal: pill/strip can still proceed without duplicate badge
    return { success: true, data: null };
  }
}

export async function handleQuickSaveActiveTab(tabId?: number): Promise<MessageResponse> {
  let targetTabId = tabId;
  if (targetTabId === undefined) {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
    targetTabId = active?.id;
  }
  if (targetTabId === undefined) {
    return { success: false, error: 'No active tab to save.' };
  }

  const token = await storage.getToken();
  if (!token) {
    await showActionFeedback(targetTabId, 'error');
    return { success: false, error: 'Connect your PaperPal account first.' };
  }

  await showActionFeedback(targetTabId, 'saving');
  try {
    const extracted = await extractTabData(targetTabId);
    const folderId = await storage.getLastFolderId();

    if (
      (extracted.pageKind === 'direct_pdf' || extracted.pageKind === 'academic_paper') &&
      extracted.pdfUrl
    ) {
      const pdfResult = await handleSavePdf(
        {
          pdfUrl: extracted.pdfUrl,
          title: extracted.title,
          pageUrl: extracted.canonicalUrl || extracted.url,
          folderId,
          author: extracted.metadata.author,
          academic: extracted.academic,
          tabId: targetTabId,
        },
        targetTabId
      );
      if (pdfResult.success) {
        await showActionFeedback(targetTabId, 'saved');
      } else {
        await showActionFeedback(targetTabId, 'error');
      }
      return pdfResult;
    }

    const result = await libraryApi.clipFromWeb({
      url: extracted.url,
      title: extracted.title,
      content: extracted.content,
      content_markdown: extracted.contentMarkdown || undefined,
      site_name: extracted.metadata.siteName,
      published_date: extracted.metadata.publishedDate,
      excerpt: extracted.excerpt || undefined,
      folder: folderId,
      metadata: {
        author: extracted.metadata.author,
        description: extracted.metadata.description,
        domain: extracted.metadata.domain,
      },
    });
    await invalidateAllCaches();
    notifyItemSaved({
      kind: 'article',
      id: result.id,
      title: result.title || extracted.title,
      folder: result.folder ?? folderId ?? null,
      url: extracted.url,
      tabId: targetTabId,
    });
    await showActionFeedback(targetTabId, 'saved');
    return { success: true, data: result };
  } catch (error) {
    await showActionFeedback(targetTabId, 'error');
    return {
      success: false,
      error: getApiErrorMessage(error, 'Quick-save failed.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

function normalizeCitationPayload(data: CitationMetadata): CitationPayload {
  return {
    url: data.url,
    title: data.title,
    author: data.author,
    publication_date: data.publication_date ?? data.publicationDate,
    access_date: data.access_date ?? data.accessDate ?? new Date().toISOString().split('T')[0],
    style: data.style,
    journal: data.journal,
    doi: data.doi,
    volume: data.volume,
    issue: data.issue,
    pages: data.pages,
    publisher: data.publisher,
    site_name: data.site_name,
  };
}

export async function handleInternalMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse> {
  switch (message.action) {
    case 'getAuthStatus':
      return handleGetAuthStatus(Boolean(message.verify));

    case 'connectWithToken':
      return handleConnectWithToken(message.token);

    case 'disconnect':
      return handleDisconnect();

    case 'getLibraryIndex':
      try {
        const index = await getCachedLibraryIndex({ force: Boolean(message.force) });
        return { success: true, data: index };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Failed to load library index.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'invalidateLibraryCache':
      await invalidateAllCaches();
      return { success: true, data: null };

    case 'getUsage':
      try {
        const usage = await getCachedUsage({ force: Boolean(message.force) });
        return { success: true, data: usage };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Failed to load usage.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'getLibraryStats':
      try {
        const index = await getCachedLibraryIndex();
        return {
          success: true,
          data: {
            document_count: index.documents.length,
            web_clip_count: index.web_clips.length,
          },
        };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Failed to load library stats.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'extractTab':
      try {
        const extracted = await extractTabData(message.tabId);
        return { success: true, data: extracted };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Failed to extract page content.'),
        };
      }

    case 'clipPage':
    case 'saveArticle':
      return handleSaveArticle(message.data, message.tabId ?? sender.tab?.id);

    case 'saveCurrentTabArticle':
      try {
        const extracted = await extractTabData(sender.tab?.id);
        const folderId = await storage.getLastFolderId();
        return await handleSaveArticle(
          {
            url: extracted.url,
            title: extracted.title,
            content: extracted.content,
            content_markdown: extracted.contentMarkdown || undefined,
            site_name: extracted.metadata.siteName,
            published_date: extracted.metadata.publishedDate,
            excerpt: extracted.excerpt || undefined,
            folder: folderId,
            metadata: {
              author: extracted.metadata.author,
              description: extracted.metadata.description,
              domain: extracted.metadata.domain,
            },
          },
          sender.tab?.id
        );
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Failed to save article.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'savePdf':
      return handleSavePdf(message.data, sender.tab?.id);

    case 'checkDuplicate':
      return handleCheckDuplicate(message.data);

    case 'quickSaveActiveTab':
      return handleQuickSaveActiveTab(message.tabId);

    case 'searchLibrary':
      try {
        const results = await libraryApi.searchDocuments(message.query, {
          folderId: message.folderId,
        });
        return { success: true, data: results };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Search failed.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'chatWithPage':
      try {
        const result = await aiApi.chatWithContent({
          url: message.pageData.url,
          title: message.pageData.title,
          content: message.pageData.content,
          metadata: message.pageData.metadata,
          query: message.query,
          include_library: message.includeLibrary ?? true,
        });
        if (result.is_new_clip) {
          await invalidateLibraryIndex();
        }
        return { success: true, data: result };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Chat failed.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'generateCitation':
      try {
        const result = await citationsApi.generateCitation(normalizeCitationPayload(message.data));
        return { success: true, data: result };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Citation generation failed.'),
          code: isApiError(error) ? error.code : undefined,
        };
      }

    case 'openSidePanel':
      try {
        if (message.intent) {
          await storePendingIntent(message.intent);
        }
        const tabId = sender.tab?.id;
        const windowId = sender.tab?.windowId ?? (await chrome.windows.getCurrent()).id;
        if (typeof tabId === 'number') {
          await chrome.sidePanel.open({ tabId });
        } else if (typeof windowId === 'number') {
          await chrome.sidePanel.open({ windowId });
        }
        return { success: true, data: null };
      } catch (error) {
        return {
          success: false,
          error: getApiErrorMessage(error, 'Failed to open side panel.'),
        };
      }

    case 'consumePendingIntent': {
      const intent = await consumePendingIntent();
      return { success: true, data: intent };
    }

    case 'reportTabClassification': {
      const tabId = sender.tab?.id;
      const url = sender.tab?.url;
      if (typeof tabId === 'number' && url) {
        await setTabClassification(tabId, {
          url,
          pageKind: message.pageKind,
          pdfUrl: message.pdfUrl ?? null,
        });
      }
      return { success: true, data: null };
    }

    case 'getTabState': {
      let tabId = message.tabId;
      if (tabId === undefined) {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        tabId = active?.id;
      }
      if (tabId === undefined) {
        return { success: true, data: null };
      }
      let state = getTabState(tabId);
      if (!state) {
        const tab = await chrome.tabs.get(tabId);
        state = await updateTabFromUrl(tabId, tab.url);
      }
      return { success: true, data: state };
    }

    case 'getPillSettings': {
      const [token, mode, mutedOrigins] = await Promise.all([
        storage.getToken(),
        storage.getPillMode(),
        storage.getMutedOrigins(),
      ]);
      return {
        success: true,
        data: {
          mode,
          mutedOrigins,
          isAuthenticated: Boolean(token),
        },
      };
    }

    case 'muteOrigin': {
      const next = await storage.addMutedOrigin(message.origin);
      return { success: true, data: next };
    }

    default:
      return { success: false, error: 'Unknown action.' };
  }
}

// ---------------------------------------------------------------------------
// Context menu & keyboard command handlers
// ---------------------------------------------------------------------------

export function handleContextMenuClick(
  info: chrome.contextMenus.OnClickData,
  tab?: chrome.tabs.Tab
): void {
  // Open the side panel immediately inside the user-gesture turn before any await!
  if (typeof tab?.windowId === 'number') {
    void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
  } else if (typeof tab?.id === 'number') {
    void chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  }

  let intent: PendingSidePanelIntent | null = null;
  const now = Date.now();

  if (info.menuItemId === CONTEXT_MENU_IDS.ASK_SELECTION && info.selectionText?.trim()) {
    intent = {
      type: 'ask_selection',
      text: info.selectionText.trim(),
      pageUrl: info.pageUrl || tab?.url,
      tabId: tab?.id,
      createdAt: now,
    };
  } else if (info.menuItemId === CONTEXT_MENU_IDS.SEARCH_SELECTION && info.selectionText?.trim()) {
    intent = {
      type: 'search_selection',
      text: info.selectionText.trim(),
      createdAt: now,
    };
  } else if (info.menuItemId === CONTEXT_MENU_IDS.SAVE_PAGE) {
    intent = {
      type: 'save_page',
      pageUrl: info.linkUrl || info.pageUrl || tab?.url,
      tabId: tab?.id,
      createdAt: now,
    };
  }

  if (intent) {
    void storePendingIntent(intent);
  }
}

export function handleCommand(command: string, tab?: chrome.tabs.Tab): void {
  if (command === 'quick-save') {
    void handleQuickSaveActiveTab(tab?.id);
  }
}

// ---------------------------------------------------------------------------
// Chrome event listener registration (guarded for unit tests)
// ---------------------------------------------------------------------------

export function registerBackgroundListeners(): void {
  if (typeof chrome === 'undefined' || !chrome.runtime) return;

  void configureSidePanelBehavior();

  chrome.runtime.onInstalled?.addListener(() => {
    void chrome.storage.local.remove([...LEGACY_AUTH_KEYS]);
    void configureSidePanelBehavior();
    void registerContextMenus();
  });

  chrome.runtime.onStartup?.addListener(() => {
    void configureSidePanelBehavior();
    void registerContextMenus();
  });

  chrome.contextMenus?.onClicked?.addListener(handleContextMenuClick);
  chrome.commands?.onCommand?.addListener(handleCommand);

  chrome.runtime.onMessageExternal?.addListener(
    (
      message: ExternalExtensionMessage,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: ExternalExtensionResponse) => void
    ) => {
      void handleExternalMessage(message, sender).then(sendResponse);
      return true;
    }
  );

  chrome.runtime.onMessage?.addListener(
    (
      message: ExtensionMessage,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: MessageResponse) => void
    ) => {
      if (!message || typeof message !== 'object' || !('action' in message)) {
        return false;
      }
      void handleInternalMessage(message, sender).then(sendResponse);
      return true;
    }
  );

  // Dynamic toolbar badge updates
  chrome.tabs?.onActivated?.addListener(({ tabId }) => {
    void chrome.tabs
      .get(tabId)
      .then((tab) => updateTabFromUrl(tabId, tab.url))
      .catch(() => {});
  });

  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'complete') {
      void updateTabFromUrl(tabId, changeInfo.url || tab.url);
    }
  });

  chrome.tabs?.onRemoved?.addListener((tabId) => {
    clearTabState(tabId);
  });

  // Invalidate session caches if the stored token changes externally
  chrome.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.extensionToken) {
      void invalidateAllCaches();
    }
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.id) {
  registerBackgroundListeners();
}
