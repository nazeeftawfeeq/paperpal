// Extension message types for communication between components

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

// Messages from popup/sidepanel to background
export type ExtensionMessage =
  | { action: 'clipPage'; data: PageMetadata }
  | { action: 'chatWithPage'; query: string; pageData: PageMetadata }
  | { action: 'searchLibrary'; query: string }
  | { action: 'generateCitation'; data: CitationMetadata }
  | { action: 'openSidePanel' }
  | { action: 'getAuthStatus' }
  | { action: 'logout' }
  | { action: 'getLibraryStats' };

// Messages to content script
export type ContentScriptMessage =
  | { action: 'extractPageData' }
  | { action: 'getSelection' };

// Generic message response type
export type MessageResponse<T = any> =
  | { success: true; data: T }
  | { success: false; error: string };
