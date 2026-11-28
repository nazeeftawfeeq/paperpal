// Background service worker - handles extension messages, external web-app handoff, and API communication

import axios from 'axios';
import {
  AuthStatusData,
  ExtensionMessage,
  ExternalExtensionMessage,
  ExternalExtensionResponse,
  MessageResponse,
} from '../shared/types/messages';
import {
  aiApi,
  authApi,
  citationsApi,
  getApiErrorMessage,
  libraryApi,
  storage,
} from '../shared/api/client';
import { isAllowedWebOrigin } from '../shared/config';

// Drop legacy JWT storage keys on install/update so upgraded installs start clean.
chrome.runtime.onInstalled.addListener(() => {
  void chrome.storage.local.remove(['access', 'refresh']);
});

// Handle messages from the PaperPal web app (/connect-extension) via externally_connectable
chrome.runtime.onMessageExternal.addListener(
  (
    message: ExternalExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: ExternalExtensionResponse) => void
  ) => {
    handleExternalMessage(message, sender).then(sendResponse);
    return true; // Keep channel open for async response
  }
);

async function handleExternalMessage(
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
      }
      return { ok: true };
    }

    default:
      return { ok: false, error: 'Unknown external message type.' };
  }
}

// Handle internal messages from popup/sidepanel/content scripts
chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  switch (message.action) {
    case 'getAuthStatus':
      handleGetAuthStatus(Boolean(message.verify)).then(sendResponse);
      return true;

    case 'connectWithToken':
      handleConnectWithToken(message.token).then(sendResponse);
      return true;

    case 'disconnect':
      handleDisconnect().then(sendResponse);
      return true;

    case 'clipPage':
      handleClipPage(message.data).then(sendResponse);
      return true;

    case 'searchLibrary':
      handleSearchLibrary(message.query).then(sendResponse);
      return true;

    case 'chatWithPage':
      handleChatWithPage(message.pageData, message.query).then(sendResponse);
      return true;

    case 'generateCitation':
      handleGenerateCitation(message.data).then(sendResponse);
      return true;

    case 'openSidePanel':
      handleOpenSidePanel().then(sendResponse);
      return true;

    case 'getLibraryStats':
      handleGetLibraryStats().then(sendResponse);
      return true;

    default:
      sendResponse({ success: false, error: 'Unknown action' });
      return false;
  }
});

// Get authentication status (optionally verifying the stored token against /accounts/me/)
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
      if (axios.isAxiosError(error) && error.response?.status === 401) {
        // Response interceptor already cleared storage; inform UI it was revoked.
        return {
          success: true,
          data: { isAuthenticated: false, user: null, revoked: true },
        };
      }
      // Network/server outage: keep local connection so temporary glitches don't sign out the user.
      return {
        success: true,
        data: { isAuthenticated: true, user: cachedUser, offline: true },
      };
    }
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to get auth status'),
    };
  }
}

// Validate and store a manually pasted one-time extension token
async function handleConnectWithToken(rawToken: string): Promise<MessageResponse<AuthStatusData>> {
  try {
    const user = await authApi.connectWithToken(rawToken);
    return {
      success: true,
      data: { isAuthenticated: true, user },
    };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Invalid or revoked connection token.'),
    };
  }
}

// Revoke token server-side and clear local credentials
async function handleDisconnect(): Promise<MessageResponse<null>> {
  try {
    await authApi.disconnect();
    return { success: true, data: null };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Disconnect failed'),
    };
  }
}

// Handle clip page
async function handleClipPage(pageData: any): Promise<MessageResponse> {
  try {
    await chrome.storage.local.set({
      clippingStatus: 'loading',
      clippingMessage: '',
    });

    const result = await libraryApi.clipFromWeb(pageData);

    const { recentClips = [] } = await chrome.storage.local.get(['recentClips']);
    const newClips = [
      { ...result, clipped_at: new Date().toISOString() },
      ...recentClips.slice(0, 9),
    ];
    await chrome.storage.local.set({
      recentClips: newClips,
      clippingStatus: 'success',
      clippingMessage: result.is_duplicate ? 'Page already in library' : 'Page clipped successfully',
    });

    setTimeout(async () => {
      await chrome.storage.local.set({
        clippingStatus: 'idle',
        clippingMessage: '',
      });
    }, 3000);

    return { success: true, data: result };
  } catch (error) {
    const message = getApiErrorMessage(error, 'Failed to clip page');
    await chrome.storage.local.set({
      clippingStatus: 'error',
      clippingMessage: message,
    });

    return {
      success: false,
      error: message,
    };
  }
}

// Handle library search
async function handleSearchLibrary(query: string): Promise<MessageResponse> {
  try {
    const results = await libraryApi.searchDocuments(query);
    return { success: true, data: results };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Search failed'),
    };
  }
}

// Handle chat with page
async function handleChatWithPage(pageData: any, query: string): Promise<MessageResponse> {
  try {
    const result = await aiApi.chatWithContent(pageData, query, true);
    return { success: true, data: result };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Chat failed'),
    };
  }
}

// Handle citation generation
async function handleGenerateCitation(data: any): Promise<MessageResponse> {
  try {
    const result = await citationsApi.generateCitation(data);
    return { success: true, data: result };
  } catch (error) {
    return {
      success: false,
      error: getApiErrorMessage(error, 'Citation generation failed'),
    };
  }
}

// Open side panel
async function handleOpenSidePanel(): Promise<MessageResponse> {
  try {
    const currentWindow = await chrome.windows.getCurrent();
    if (currentWindow.id !== undefined) {
      await chrome.sidePanel.open({ windowId: currentWindow.id });
    }
    return { success: true, data: null };
  } catch (error) {
    console.error('Failed to open side panel:', error);
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to open side panel'),
    };
  }
}

// Get library statistics (document and web clip counts)
async function handleGetLibraryStats(): Promise<MessageResponse> {
  try {
    let webClipCount = 0;
    try {
      const webClipsResponse = await libraryApi.getWebClips();
      webClipCount = Array.isArray(webClipsResponse)
        ? webClipsResponse.length
        : (webClipsResponse.results?.length || 0);
    } catch (err) {
      console.error('[Background] Error fetching web clips:', err);
    }

    let documentCount = 0;
    try {
      const documentsResponse = await libraryApi.getDocuments();
      documentCount = Array.isArray(documentsResponse)
        ? documentsResponse.length
        : (documentsResponse.results?.length || 0);
    } catch (err) {
      console.error('[Background] Error fetching documents:', err);
    }

    return {
      success: true,
      data: {
        document_count: documentCount,
        web_clip_count: webClipCount,
      },
    };
  } catch (error) {
    console.error('[Background] Failed to get library stats:', error);
    return {
      success: false,
      error: getApiErrorMessage(error, 'Failed to get library stats'),
    };
  }
}
