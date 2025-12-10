// Content script - runs on all pages, extracts page data

import { ContentScriptMessage, MessageResponse, PageMetadata } from '../shared/types/messages';

console.log('PaperPal content script loaded');

// Listen for messages from background/popup
chrome.runtime.onMessage.addListener((message: ContentScriptMessage, _sender, sendResponse) => {
  console.log('Content script received message:', message);

  switch (message.action) {
    case 'extractPageData':
      const pageData = extractPageData();
      sendResponse({ success: true, data: pageData } as MessageResponse<PageMetadata>);
      return false;

    case 'getSelection':
      const selection = window.getSelection()?.toString() || '';
      sendResponse({ success: true, data: selection } as MessageResponse<string>);
      return false;

    default:
      sendResponse({ success: false, error: 'Unknown action' } as MessageResponse);
      return false;
  }
});

// Extract page metadata and content
function extractPageData(): PageMetadata {
  const url = window.location.href;
  const domain = window.location.hostname;

  // Extract title
  const title = document.title ||
    document.querySelector('h1')?.textContent ||
    document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
    'Untitled';

  // Extract author
  const author =
    document.querySelector('meta[name="author"]')?.getAttribute('content') ||
    document.querySelector('meta[property="article:author"]')?.getAttribute('content') ||
    document.querySelector('[rel="author"]')?.textContent ||
    undefined;

  // Extract description
  const description =
    document.querySelector('meta[name="description"]')?.getAttribute('content') ||
    document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
    undefined;

  // Extract main content
  const content = extractMainContent();

  return {
    url,
    title: title.trim(),
    content,
    metadata: {
      author: author?.trim(),
      description: description?.trim(),
      domain
    }
  };
}

// Extract main text content from page
function extractMainContent(): string {
  // Clone the body to avoid modifying the actual page
  const clone = document.body.cloneNode(true) as HTMLElement;

  // Remove unwanted elements
  const selectorsToRemove = [
    'script',
    'style',
    'nav',
    'header',
    'footer',
    'aside',
    'iframe',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    '.advertisement',
    '.ad',
    '.sidebar',
    '.menu'
  ];

  selectorsToRemove.forEach(selector => {
    clone.querySelectorAll(selector).forEach(el => el.remove());
  });

  // Get text content
  let text = clone.innerText || clone.textContent || '';

  // Clean up whitespace
  text = text
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
    .join('\n');

  // Limit to first 50,000 characters
  return text.slice(0, 50000);
}

// Export for testing
if (typeof window !== 'undefined') {
  (window as any).__paperpal_extractPageData = extractPageData;
}
