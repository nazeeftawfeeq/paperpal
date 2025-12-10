// Background service worker - handles messages and API communication

import { ExtensionMessage, MessageResponse } from '../shared/types/messages';
import { authApi, libraryApi, aiApi, citationsApi } from '../shared/api/client';

console.log('PaperPal background service worker loaded');

// Handle messages from popup/sidepanel/content scripts
chrome.runtime.onMessage.addListener((message: ExtensionMessage, _sender, sendResponse) => {
  console.log('Background received message:', message);

  // Handle different message types
  switch (message.action) {
    case 'getAuthStatus':
      handleGetAuthStatus().then(sendResponse);
      return true; // Keep channel open for async response

    case 'logout':
      handleLogout().then(sendResponse);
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

// Get authentication status
async function handleGetAuthStatus(): Promise<MessageResponse> {
  try {
    const result = await chrome.storage.local.get(['access', 'user']);
    return {
      success: true,
      data: {
        isAuthenticated: !!result.access,
        user: result.user || null
      }
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get auth status'
    };
  }
}

// Handle logout
async function handleLogout(): Promise<MessageResponse> {
  try {
    await authApi.logout();
    return { success: true, data: null };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Logout failed'
    };
  }
}

// Handle clip page
async function handleClipPage(pageData: any): Promise<MessageResponse> {
  try {
    // Set clipping status to loading
    await chrome.storage.local.set({
      clippingStatus: 'loading',
      clippingMessage: ''
    });

    const result = await libraryApi.clipFromWeb(pageData);

    // Store in recent clips
    const { recentClips = [] } = await chrome.storage.local.get(['recentClips']);
    const newClips = [
      { ...result, clipped_at: new Date().toISOString() },
      ...recentClips.slice(0, 9) // Keep last 10
    ];
    await chrome.storage.local.set({
      recentClips: newClips,
      clippingStatus: 'success',
      clippingMessage: result.is_duplicate ? 'Page already in library' : 'Page clipped successfully'
    });

    // Clear status after 3 seconds
    setTimeout(async () => {
      await chrome.storage.local.set({
        clippingStatus: 'idle',
        clippingMessage: ''
      });
    }, 3000);

    return { success: true, data: result };
  } catch (error) {
    await chrome.storage.local.set({
      clippingStatus: 'error',
      clippingMessage: error instanceof Error ? error.message : 'Failed to clip page'
    });

    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to clip page'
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
      error: error instanceof Error ? error.message : 'Search failed'
    };
  }
}

// Handle chat with page
async function handleChatWithPage(pageData: any, query: string): Promise<MessageResponse> {
  try {
    const result = await aiApi.chatWithContent(
      pageData,
      query,
      true // Include library search
    );
    return { success: true, data: result };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Chat failed'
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
      error: error instanceof Error ? error.message : 'Citation generation failed'
    };
  }
}

// Open side panel
async function handleOpenSidePanel(): Promise<MessageResponse> {
  try {
    // Get current window and open side panel
    const currentWindow = await chrome.windows.getCurrent();
    if (currentWindow.id !== undefined) {
      await chrome.sidePanel.open({ windowId: currentWindow.id });
    }
    return { success: true, data: null };
  } catch (error) {
    console.error('Failed to open side panel:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to open side panel'
    };
  }
}

// Get library statistics (document and web clip counts)
async function handleGetLibraryStats(): Promise<MessageResponse> {
  try {
    console.log('[Background] Fetching library stats...');

    // Fetch web clips count
    let webClipCount = 0;
    try {
      const webClipsResponse = await libraryApi.getWebClips();
      console.log('[Background] Web clips response:', webClipsResponse);
      webClipCount = Array.isArray(webClipsResponse)
        ? webClipsResponse.length
        : (webClipsResponse.results?.length || 0);
    } catch (err) {
      console.error('[Background] Error fetching web clips:', err);
      // Continue even if web clips fetch fails
    }

    // Fetch documents count from the list endpoint
    let documentCount = 0;
    try {
      const documentsResponse = await libraryApi.getDocuments();
      console.log('[Background] Documents response:', documentsResponse);
      documentCount = Array.isArray(documentsResponse)
        ? documentsResponse.length
        : (documentsResponse.results?.length || 0);
    } catch (err) {
      console.error('[Background] Error fetching documents:', err);
      // Continue even if documents fetch fails
    }

    console.log('[Background] Final counts - Docs:', documentCount, 'WebClips:', webClipCount);

    return {
      success: true,
      data: {
        document_count: documentCount,
        web_clip_count: webClipCount
      }
    };
  } catch (error) {
    console.error('[Background] Failed to get library stats:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get library stats'
    };
  }
}
