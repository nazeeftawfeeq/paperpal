/**
 * PaperPal Chrome Extension MV3 Background Service Worker.
 *
 * Responsibilities:
 * - Hybrid action behavior (`openPanelOnActionClick: false` -> Smart Capture Popup on toolbar click)
 * - Persistent Side Panel via Popup launcher, `open-side-panel` (`Alt+Shift+P`), context menus, or web button
 * - 3 right-click context menus (headless page/link save + selection intents via `chrome.storage.session`)
 * - `quick-save` (`Alt+Shift+S`) keyboard command with toolbar badge feedback (`…` -> `✓` / `!`)
 * - `externally_connectable` token/disconnect/ping (+ `lastMutationAt`) handoff from PaperPal web app
 * - Session-cached `/library/index/` and `/accounts/usage/` (`libraryCache.ts`)
 * - Dynamic `✓` / `PDF` toolbar badge (`tabState.ts`)
 * - On-demand programmatic content extraction via CRXJS `?script` asset
 */
import extractScript from '../content/extract?script';
import {
  extractArxivIdFromUrl,
  extractEmbeddedPdfUrlFromHtml,
  normalizeDoi,
  resolveAcademicPdfUrl,
} from '../extract/academicMeta';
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
  hasPdfMagicHeader,
  PdfCaptureError,
  uploadPdfBytes,
} from '../shared/api/pdfUpload';
import { isAllowedWebOrigin } from '../shared/config';
import type {
  CitationPayload,
  ClipFromWebPayload,
  IndexFolder,
  OwnedFolderSummary,
} from '../shared/types/api';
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
  peekCachedLibraryIndex,
} from './libraryCache';
import {
  classifyUrlQuick,
  clearTabState,
  getTabState,
  isRestrictedUrl,
  setTabClassification,
  setTabSaved,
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
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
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
      const [token, lastMutationAt] = await Promise.all([
        storage.getToken(),
        storage.getLastLibraryMutationAt(),
      ]);
      return {
        ok: true,
        connected: Boolean(token),
        ...(typeof lastMutationAt === 'number' ? { lastMutationAt } : {}),
      };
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

function buildOwnedFolderSummaries(folders: IndexFolder[]): OwnedFolderSummary[] {
  const owned = folders.filter((f) => f.my_role === 'owner');
  const childrenByParent = new Map<number | null, IndexFolder[]>();
  const ownedIds = new Set(owned.map((f) => f.id));

  for (const folder of owned) {
    const parentKey =
      folder.parent !== null && ownedIds.has(folder.parent) ? folder.parent : null;
    const list = childrenByParent.get(parentKey);
    if (list) {
      list.push(folder);
    } else {
      childrenByParent.set(parentKey, [folder]);
    }
  }

  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  const out: OwnedFolderSummary[] = [];
  const visit = (parentId: number | null, depth: number, ancestorPath: string[]) => {
    const children = childrenByParent.get(parentId) ?? [];
    for (const folder of children) {
      const nextPath = [...ancestorPath, folder.name];
      out.push({
        id: folder.id,
        name: folder.name,
        parent: folder.parent,
        depth,
        label: depth > 0 ? `${'  '.repeat(depth)}${folder.name}` : folder.name,
        pathLabel: nextPath.join(' / '),
      });
      visit(folder.id, depth + 1, nextPath);
    }
  };

  visit(null, 0, []);
  return out;
}

async function resolveFolderNameFromCache(folderId: number | null): Promise<string | null> {
  if (folderId === null) return null;
  try {
    const index = await peekCachedLibraryIndex();
    const match = index?.folders.find((f) => f.id === folderId);
    return match?.name ?? null;
  } catch {
    return null;
  }
}

export async function refreshTabSavedBadge(
  tabId: number,
  query: DuplicateCheckRequest
): Promise<void> {
  if (!query.url || isRestrictedUrl(query.url)) return;
  try {
    const origin = new URL(query.url).origin;
    if (isAllowedWebOrigin(origin)) return;
  } catch {
    return;
  }

  try {
    const token = await storage.getToken();
    if (!token) {
      await setTabSaved(tabId, false, query.url);
      return;
    }
    const index = await getCachedLibraryIndex();
    const match = findDuplicateInIndex(query, index);
    await setTabSaved(tabId, Boolean(match), query.url);
  } catch {
    // Non-fatal: keep existing classification badge
  }
}

function notifyItemSaved(item: SavedItemNotice): void {
  void storage.touchLastLibraryMutationAt().catch(() => {});
  if (typeof item.tabId === 'number') {
    void setTabSaved(item.tabId, true);
  }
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
    const finalFolder = result.folder ?? payload.folder ?? null;
    const folderName = await resolveFolderNameFromCache(finalFolder);
    await invalidateAllCaches();
    notifyItemSaved({
      kind: 'article',
      id: result.id,
      title: result.title || payload.title,
      folder: finalFolder,
      folderName,
      url: payload.url,
      tabId,
    });
    return {
      success: true,
      data: {
        ...result,
        folder: finalFolder,
        folder_name: folderName,
      },
    };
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
    const folderName = await resolveFolderNameFromCache(effectiveFolderId);

    let bytes: Uint8Array;
    let filename: string | undefined;
    let oaSource: string | undefined;

    try {
      const fetched = await fetchPdfViaTabOrWorker(
        request.pdfUrl,
        maxUploadMb,
        request.tabId ?? senderTabId
      );
      bytes = fetched.bytes;
      filename = fetched.filename;
    } catch (fetchError) {
      if (
        !(fetchError instanceof PdfCaptureError) ||
        (fetchError.code !== 'not_pdf' && fetchError.code !== 'network')
      ) {
        throw fetchError;
      }

      const doi = normalizeDoi(request.academic?.doi);
      let oaFetched: { bytes: Uint8Array; filename?: string } | null = null;

      if (doi) {
        try {
          const oa = await libraryApi.lookupOpenAccess(doi);
          if (oa.found && oa.pdf_url) {
            try {
              oaFetched = await fetchPdfBytesWithCredentials(oa.pdf_url, maxUploadMb);
              oaSource = oa.source || 'Open Access';
            } catch (oaDownloadError) {
              if (
                oaDownloadError instanceof PdfCaptureError &&
                oaDownloadError.code === 'file_too_large'
              ) {
                throw oaDownloadError;
              }
              oaFetched = null;
            }
          }
        } catch (oaLookupError) {
          if (
            oaLookupError instanceof PdfCaptureError &&
            oaLookupError.code === 'file_too_large'
          ) {
            throw oaLookupError;
          }
          oaFetched = null;
        }
      }

      if (!oaFetched) {
        return {
          success: false,
          code: 'not_pdf',
          error: doi
            ? 'Publisher PDF is paywalled and no Open Access copy was found.'
            : fetchError.message,
          oaChecked: Boolean(doi),
        };
      }

      bytes = oaFetched.bytes;
      filename = oaFetched.filename;
    }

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

    const finalFolder = uploaded.folder ?? effectiveFolderId ?? null;
    await invalidateAllCaches();
    notifyItemSaved({
      kind: 'document',
      id: uploaded.id,
      title: uploaded.extracted_title || uploaded.title || request.title,
      folder: finalFolder,
      folderName,
      oaSource,
      url: request.pageUrl || request.pdfUrl,
      tabId: request.tabId ?? senderTabId,
    });
    return {
      success: true,
      data: {
        ...uploaded,
        folder: finalFolder,
        folder_name: folderName,
        ...(oaSource ? { oa_source: oaSource } : {}),
      },
    };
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

async function handleCheckDuplicate(
  query: DuplicateCheckRequest,
  senderTabId?: number
): Promise<MessageResponse> {
  try {
    const token = await storage.getToken();
    if (!token) {
      return { success: true, data: null };
    }
    const index = await getCachedLibraryIndex();
    const match = findDuplicateInIndex(query, index);
    if (typeof senderTabId === 'number') {
      void setTabSaved(senderTabId, Boolean(match), query.url);
    }
    return { success: true, data: match };
  } catch {
    // Non-fatal: pill/strip can still proceed without duplicate badge
    return { success: true, data: null };
  }
}

async function handleCheckDuplicates(items: DuplicateCheckRequest[]): Promise<MessageResponse> {
  try {
    const token = await storage.getToken();
    if (!token || items.length === 0) {
      return { success: true, data: items.map(() => null) };
    }
    const index = await getCachedLibraryIndex();
    return {
      success: true,
      data: items.map((item) => findDuplicateInIndex(item, index)),
    };
  } catch {
    return { success: true, data: items.map(() => null) };
  }
}

async function handleGetOwnedFolders(): Promise<MessageResponse<OwnedFolderSummary[]>> {
  try {
    const index = await getCachedLibraryIndex();
    return {
      success: true,
      data: buildOwnedFolderSummaries(index.folders),
    };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to load folders.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

async function handleMoveItem(
  kind: 'document' | 'article',
  id: number,
  folderId: number | null,
  confirmUnshare?: boolean,
  senderTabId?: number
): Promise<MessageResponse> {
  try {
    let title = '';
    if (kind === 'document') {
      const updated = await libraryApi.moveDocument(id, folderId, { confirmUnshare });
      title = updated.extracted_title || updated.title || '';
    } else {
      const updated = await libraryApi.updateWebClip(id, { folder: folderId }, { confirmUnshare });
      title = updated.title || '';
    }
    const folderName = await resolveFolderNameFromCache(folderId);
    await storage.setLastFolderId(folderId);
    await invalidateAllCaches();
    notifyItemSaved({
      kind,
      id,
      title,
      folder: folderId,
      folderName,
      tabId: senderTabId,
    });
    return {
      success: true,
      data: {
        id,
        kind,
        folder: folderId,
        folder_name: folderName,
      },
    };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to move item.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

async function handleCreateFolder(
  name: string,
  parent: number | null = null
): Promise<MessageResponse> {
  const trimmed = name.trim();
  if (!trimmed) {
    return { success: false, error: 'Please enter a folder name.' };
  }
  try {
    const created = await libraryApi.createFolder(trimmed, parent);
    await storage.setLastFolderId(created.id);
    await storage.touchLastLibraryMutationAt();
    await invalidateAllCaches();
    return { success: true, data: created };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to create folder.'),
      code: isApiError(error) ? error.code : undefined,
    };
  }
}

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCharCode(code) : '';
    });
}

function deriveTitleFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    const cleaned = segment
      .replace(/\.pdf$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || parsed.hostname.replace(/^www\./i, '') || 'Untitled';
  } catch {
    return 'Untitled';
  }
}

function extractDoiFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    const decoded = decodeURIComponent(parsed.pathname + parsed.search);
    const match = /\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)\b/.exec(decoded);
    return match ? normalizeDoi(match[1]) : undefined;
  } catch {
    return undefined;
  }
}

function extractBasicHtmlArticle(html: string): { title?: string; text: string } {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch
    ? decodeBasicHtmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim()
    : undefined;
  const cleaned = html
    .replace(/<(script|style|noscript|svg|template|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeBasicHtmlEntities(cleaned).replace(/\s+/g, ' ').trim();
  return { title: title || undefined, text };
}

export async function handleSaveLink(
  linkUrl: string,
  selectionText?: string,
  tabId?: number
): Promise<MessageResponse> {
  if (isRestrictedUrl(linkUrl)) {
    if (typeof tabId === 'number') {
      await showActionFeedback(tabId, 'error');
    }
    return { success: false, error: 'This link cannot be saved to PaperPal.' };
  }

  const token = await storage.getToken();
  if (!token) {
    if (typeof tabId === 'number') {
      await showActionFeedback(tabId, 'error');
    }
    return { success: false, error: 'Connect your PaperPal account first.' };
  }

  if (typeof tabId === 'number') {
    await showActionFeedback(tabId, 'saving');
  }

  try {
    const folderId = await storage.getLastFolderId();
    const cleanedSelection = selectionText?.trim();
    const fallbackTitle =
      cleanedSelection && !/^https?:\/\//i.test(cleanedSelection)
        ? cleanedSelection.slice(0, 200)
        : deriveTitleFromUrl(linkUrl);

    const arxivId = extractArxivIdFromUrl(linkUrl);
    const doi = extractDoiFromUrl(linkUrl);
    const resolvedPdfUrl = resolveAcademicPdfUrl(linkUrl, null);

    if (resolvedPdfUrl) {
      const pdfResult = await handleSavePdf(
        {
          pdfUrl: resolvedPdfUrl,
          title: fallbackTitle,
          pageUrl: linkUrl,
          folderId,
          academic:
            arxivId || doi
              ? {
                  arxivId,
                  doi,
                  pdfUrl: resolvedPdfUrl,
                }
              : { pdfUrl: resolvedPdfUrl },
        },
        undefined
      );
      if (typeof tabId === 'number') {
        await showActionFeedback(tabId, pdfResult.success ? 'saved' : 'error');
      }
      return pdfResult;
    }

    // Generic link: fetch directly in service worker to check if it serves a PDF or HTML article
    const maxUploadMb = await resolveMaxUploadMb();
    const maxBytes = Math.max(1, maxUploadMb) * 1024 * 1024;
    const response = await fetch(linkUrl, {
      method: 'GET',
      credentials: 'include',
    });

    if (!response.ok) {
      if (typeof tabId === 'number') {
        await showActionFeedback(tabId, 'error');
      }
      return { success: false, error: `Could not fetch linked page (HTTP ${response.status}).` };
    }

    const declaredLength = Number.parseInt(response.headers.get('content-length') || '', 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      if (typeof tabId === 'number') {
        await showActionFeedback(tabId, 'error');
      }
      return {
        success: false,
        code: 'file_too_large',
        error: `This file is too large. The limit is ${maxUploadMb} MB.`,
      };
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const finalUrl = response.url || linkUrl;

    if (hasPdfMagicHeader(bytes)) {
      const folderName = await resolveFolderNameFromCache(folderId);
      const uploaded = await uploadPdfBytes(
        bytes,
        {
          title: fallbackTitle,
          pageUrl: finalUrl,
          pdfUrl: finalUrl,
          folderId,
          academic: arxivId || doi ? { arxivId, doi, pdfUrl: finalUrl } : { pdfUrl: finalUrl },
        },
        { maxUploadMb }
      );
      const finalFolder = uploaded.folder ?? folderId ?? null;
      await invalidateAllCaches();
      notifyItemSaved({
        kind: 'document',
        id: uploaded.id,
        title: uploaded.extracted_title || uploaded.title || fallbackTitle,
        folder: finalFolder,
        folderName,
        url: finalUrl,
      });
      if (typeof tabId === 'number') {
        await showActionFeedback(tabId, 'saved');
      }
      return {
        success: true,
        data: { ...uploaded, folder: finalFolder, folder_name: folderName },
      };
    }

    const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 500_000));
    const embeddedPdf = extractEmbeddedPdfUrlFromHtml(html, finalUrl);
    if (embeddedPdf) {
      const pdfResult = await handleSavePdf(
        {
          pdfUrl: embeddedPdf,
          title: fallbackTitle,
          pageUrl: finalUrl,
          folderId,
          academic: arxivId || doi ? { arxivId, doi, pdfUrl: embeddedPdf } : { pdfUrl: embeddedPdf },
        },
        undefined
      );
      if (typeof tabId === 'number') {
        await showActionFeedback(tabId, pdfResult.success ? 'saved' : 'error');
      }
      return pdfResult;
    }

    const { title: htmlTitle, text } = extractBasicHtmlArticle(html);
    if (text.length < 80) {
      if (typeof tabId === 'number') {
        await showActionFeedback(tabId, 'error');
      }
      return {
        success: false,
        error: 'Could not extract a PDF or readable article from that link.',
      };
    }

    const domain = (() => {
      try {
        return new URL(finalUrl).hostname;
      } catch {
        return '';
      }
    })();

    const articleResult = await handleSaveArticle(
      {
        url: finalUrl,
        title: (htmlTitle || fallbackTitle).slice(0, 300),
        content: text.slice(0, 180_000),
        folder: folderId,
        metadata: { domain },
      },
      undefined
    );
    if (typeof tabId === 'number') {
      await showActionFeedback(tabId, articleResult.success ? 'saved' : 'error');
    }
    return articleResult;
  } catch (error) {
    if (typeof tabId === 'number') {
      await showActionFeedback(tabId, 'error');
    }
    return {
      success: false,
      error: getApiErrorMessage(error, 'Could not save linked page.'),
      code: isApiError(error) ? error.code : undefined,
    };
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
      return handleCheckDuplicate(message.data, sender.tab?.id);

    case 'checkDuplicates':
      return handleCheckDuplicates(message.items);

    case 'getOwnedFolders':
      return handleGetOwnedFolders();

    case 'moveItem':
      return handleMoveItem(
        message.kind,
        message.id,
        message.folderId,
        message.confirmUnshare,
        sender.tab?.id
      );

    case 'createFolder':
      return handleCreateFolder(message.name, message.parent ?? null);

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

    case 'setPendingIntent': {
      await storePendingIntent(message.intent);
      return { success: true, data: null };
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
        void refreshTabSavedBadge(tabId, {
          url,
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
  // "Save to PaperPal" saves headlessly with toolbar badge feedback (no forced side-panel reflow)
  if (info.menuItemId === CONTEXT_MENU_IDS.SAVE_PAGE) {
    if (info.linkUrl) {
      void handleSaveLink(info.linkUrl, info.selectionText, tab?.id);
    } else {
      void handleQuickSaveActiveTab(tab?.id);
    }
    return;
  }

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
  }

  if (intent) {
    void storePendingIntent(intent);
  }
}

export function handleCommand(command: string, tab?: chrome.tabs.Tab): void {
  if (command === 'open-side-panel') {
    // Must be called synchronously in the command gesture turn before any await!
    if (typeof tab?.windowId === 'number' && chrome.sidePanel?.open) {
      void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    } else if (typeof tab?.id === 'number' && chrome.sidePanel?.open) {
      void chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
    }
    return;
  }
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

  // Dynamic toolbar badge updates (with non-blocking In-Library ✓ check)
  chrome.tabs?.onActivated?.addListener(({ tabId }) => {
    void chrome.tabs
      .get(tabId)
      .then((tab) =>
        updateTabFromUrl(tabId, tab.url).then((state) => {
          if (state.url) {
            void refreshTabSavedBadge(tabId, { url: state.url, pdfUrl: state.pdfUrl });
          }
        })
      )
      .catch(() => {});
  });

  chrome.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'complete') {
      const targetUrl = changeInfo.url || tab.url;
      void updateTabFromUrl(tabId, targetUrl).then((state) => {
        if (state.url) {
          void refreshTabSavedBadge(tabId, { url: state.url, pdfUrl: state.pdfUrl });
        }
      });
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
