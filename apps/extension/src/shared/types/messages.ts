// Extension message types for communication between components and web app
import { User } from './api';

export interface PageMetadata {
  url: string;
  title: string;
  content: string;  // Extracted main text
  metadata: {
    author?: string;
    description?: string;
    domain: string;
  };
}

export interface CitationMetadata {
  url: string;
  title: string;
  author?: string;
  publicationDate?: string;
  accessDate: string;
  style: 'apa' | 'mla' | 'chicago' | 'ieee' | 'harvard' | 'bibtex';
}

export interface AuthStatusData {
  isAuthenticated: boolean;
  user: User | null;
  revoked?: boolean;
  offline?: boolean;
}

// Messages from popup/sidepanel to background
export type ExtensionMessage =
  | { action: 'clipPage'; data: PageMetadata }
  | { action: 'chatWithPage'; query: string; pageData: PageMetadata }
  | { action: 'searchLibrary'; query: string }
  | { action: 'generateCitation'; data: CitationMetadata }
  | { action: 'openSidePanel' }
  | { action: 'getAuthStatus'; verify?: boolean }
  | { action: 'connectWithToken'; token: string }
  | { action: 'disconnect' }
  | { action: 'getLibraryStats' };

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
    };

export type ExternalExtensionResponse =
  | { ok: true; connected?: boolean }
  | { ok: false; error: string };

// Messages to content script
export type ContentScriptMessage =
  | { action: 'extractPageData' }
  | { action: 'getSelection' };

// Generic message response type
export type MessageResponse<T = any> =
  | { success: true; data: T }
  | { success: false; error: string };
