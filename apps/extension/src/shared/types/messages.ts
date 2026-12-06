// Typed internal, external, and content-script message contracts.
import type {
  CitationStyle,
  ClipFromWebPayload,
  InPagePillMode,
  User,
} from './api';

export type PageKind =
  | 'direct_pdf'
  | 'academic_paper'
  | 'article'
  | 'general_web'
  | 'restricted';

export interface AcademicMetadata {
  doi?: string;
  arxivId?: string;
  authors?: string[];
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  publicationYear?: number;
  publicationDate?: string;
  abstract?: string;
  pdfUrl?: string;
}

export interface PageMetadata {
  url: string;
  title: string;
  content: string;
  metadata: {
    author?: string;
    description?: string;
    domain: string;
    siteName?: string;
    publishedDate?: string;
  };
}

export interface ExtractedPageData extends PageMetadata {
  pageKind: PageKind;
  canonicalUrl: string;
  contentMarkdown: string;
  excerpt: string;
  readingTimeMinutes: number;
  selection: string;
  pdfUrl: string | null;
  academic?: AcademicMetadata;
}

export interface CitationMetadata {
  url: string;
  title: string;
  author?: string;
  publicationDate?: string;
  publication_date?: string;
  accessDate?: string;
  access_date?: string;
  style: CitationStyle;
  journal?: string;
  doi?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  site_name?: string;
}

export interface AuthStatusData {
  isAuthenticated: boolean;
  user: User | null;
  revoked?: boolean;
  offline?: boolean;
}

export interface TabClassificationState {
  tabId: number;
  url: string;
  pageKind: PageKind;
  pdfUrl: string | null;
  isSaved?: boolean;
  updatedAt: number;
}

export interface PillSettings {
  mode: InPagePillMode;
  mutedOrigins: string[];
  isAuthenticated: boolean;
}

/**
 * Pending side-panel intent handed off via `chrome.storage.session` when a right-click
 * context menu or keyboard command opens or focuses the side panel.
 */
export type PendingSidePanelIntent =
  | {
      type: 'ask_selection';
      text: string;
      pageUrl?: string;
      tabId?: number;
      createdAt: number;
    }
  | {
      type: 'search_selection';
      text: string;
      createdAt: number;
    }
  | {
      type: 'save_page';
      pageUrl?: string;
      tabId?: number;
      createdAt: number;
    }
  | {
      type: 'switch_tab';
      tab: 'ask' | 'library' | 'cite';
      tabId?: number;
      createdAt: number;
    };

export interface SavePdfRequest {
  pdfUrl: string;
  title: string;
  pageUrl?: string;
  folderId?: number | null;
  author?: string;
  academic?: AcademicMetadata;
  tabId?: number;
}

export interface DuplicateCheckRequest {
  url: string;
  canonicalUrl?: string;
  pdfUrl?: string | null;
  title?: string;
  doi?: string;
  arxivId?: string;
}

export interface SavedItemNotice {
  kind: 'document' | 'article';
  id: number;
  title: string;
  folder: number | null;
  folderName?: string | null;
  oaSource?: string;
  url?: string;
  tabId?: number;
}

export interface LibraryUpdatedBroadcast {
  type: 'PAPERPAL_LIBRARY_UPDATED';
  item: SavedItemNotice;
}

export interface DuplicateMatchResult {
  kind: 'document' | 'article';
  id: number;
  title: string;
  folder: number | null;
  matchedBy: 'doi' | 'arxiv' | 'url' | 'title';
}

// Messages from sidepanel / content scripts to the background service worker
export type ExtensionMessage =
  | { action: 'getAuthStatus'; verify?: boolean }
  | { action: 'connectWithToken'; token: string }
  | { action: 'disconnect' }
  | { action: 'getLibraryIndex'; force?: boolean }
  | { action: 'invalidateLibraryCache' }
  | { action: 'getUsage'; force?: boolean }
  | { action: 'getLibraryStats' }
  | { action: 'extractTab'; tabId?: number }
  | { action: 'clipPage'; data: ClipFromWebPayload; tabId?: number }
  | { action: 'saveArticle'; data: ClipFromWebPayload; tabId?: number }
  | { action: 'saveCurrentTabArticle' }
  | { action: 'savePdf'; data: SavePdfRequest }
  | { action: 'checkDuplicate'; data: DuplicateCheckRequest }
  | { action: 'checkDuplicates'; items: DuplicateCheckRequest[] }
  | { action: 'getOwnedFolders' }
  | {
      action: 'moveItem';
      kind: 'document' | 'article';
      id: number;
      folderId: number | null;
      confirmUnshare?: boolean;
    }
  | { action: 'createFolder'; name: string; parent?: number | null }
  | { action: 'quickSaveActiveTab'; tabId?: number }
  | { action: 'searchLibrary'; query: string; folderId?: number | null }
  | { action: 'chatWithPage'; query: string; pageData: PageMetadata; includeLibrary?: boolean }
  | { action: 'generateCitation'; data: CitationMetadata }
  | { action: 'openSidePanel'; intent?: PendingSidePanelIntent }
  | { action: 'setPendingIntent'; intent: PendingSidePanelIntent }
  | { action: 'consumePendingIntent' }
  | { action: 'reportTabClassification'; pageKind: PageKind; pdfUrl?: string | null }
  | { action: 'getTabState'; tabId?: number }
  | { action: 'getPillSettings' }
  | { action: 'muteOrigin'; origin: string };

// Messages from the PaperPal web app (/connect-extension) via chrome.runtime.sendMessage(EXTENSION_ID, ...)
export type ExternalExtensionMessage =
  | {
      type: 'PAPERPAL_EXTENSION_TOKEN';
      token: string;
      apiBase?: string;
      user?: User | null;
    }
  | {
      type: 'PAPERPAL_EXTENSION_DISCONNECT';
      tokenPrefix?: string;
    }
  | {
      type: 'PAPERPAL_EXTENSION_PING';
    }
  | {
      // The web app's top-bar extension button, while connected: open the side panel.
      type: 'PAPERPAL_OPEN_SIDE_PANEL';
    };

export type ExternalExtensionResponse =
  | { ok: true; connected?: boolean; lastMutationAt?: number }
  | { ok: false; error: string };

// Messages sent to the programmatic extraction content script (`src/content/extract.ts`)
export type ContentScriptMessage =
  | { action: 'extractPageData' }
  | { action: 'getSelection' }
  | { action: 'fetchPdfBytes'; url: string; maxBytes: number };

// Generic message response envelope
export type MessageResponse<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string; oaChecked?: boolean };
