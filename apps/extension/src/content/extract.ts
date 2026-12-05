/**
 * Programmatic extraction content script (`src/content/extract.ts`).
 *
 * Injected on demand via `chrome.scripting.executeScript` (bundled as a real CRXJS `?script`
 * asset) whenever the Side Panel opens, switches tabs, runs `quick-save`, or fetches a PDF
 * inside the active tab's authenticated browser session.
 *
 * Never mutates the live DOM.
 */
import {
  extractEmbeddedPdfUrlFromHtml,
  extractPageMetadata,
} from '../extract/academicMeta';
import { classifyPage, collectProseSignals } from '../extract/pageClassifier';
import { extractReadableContent } from '../extract/readability';
import { getAllowedWebOrigins } from '../shared/config';
import type {
  ContentScriptMessage,
  ExtractedPageData,
  MessageResponse,
} from '../shared/types/messages';

const LISTENER_FLAG = '__paperpalExtractScriptLoaded';
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

export interface TabPdfFetchResult {
  base64: string;
  byteLength: number;
  filename?: string;
}

export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.length) return false;
  // Allow a tiny leading BOM/whitespace offset (some legacy PDF servers prepend \n)
  const searchWindow = Math.min(bytes.byteLength - PDF_MAGIC.length, 16);
  for (let offset = 0; offset <= searchWindow; offset += 1) {
    let matches = true;
    for (let i = 0; i < PDF_MAGIC.length; i += 1) {
      if (bytes[offset + i] !== PDF_MAGIC[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function filenameFromContentDisposition(header: string | null): string | undefined {
  if (!header) return undefined;
  const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(header);
  if (utf8Match) {
    try {
      return decodeURIComponent(utf8Match[1]).replace(/["/\\]/g, '').trim() || undefined;
    } catch {
      // Ignore malformed encoding
    }
  }
  const asciiMatch = /filename="?([^";]+)"?/i.exec(header);
  if (asciiMatch) {
    return asciiMatch[1].replace(/["/\\]/g, '').trim() || undefined;
  }
  return undefined;
}

/**
 * Fetch a PDF in the host page's authenticated browser context (`credentials: 'include'`),
 * validating the `%PDF-` magic header and maximum byte size. If the response is a publisher
 * HTML PDF-viewer wrapper (e.g. Wiley `/doi/pdf/` or IEEE `stamp.jsp`), follows the embedded
 * PDF URL once (`depth = 1`).
 */
export async function fetchPdfInTab(
  pdfUrl: string,
  maxBytes: number,
  depth = 0
): Promise<MessageResponse<TabPdfFetchResult>> {
  try {
    const response = await fetch(pdfUrl, {
      method: 'GET',
      credentials: 'include',
    });

    if (!response.ok) {
      return {
        success: false,
        code: 'not_pdf',
        error: `Couldn't download PDF directly (HTTP ${response.status}) — open the PDF tab first and click Import PDF.`,
      };
    }

    const declaredLength = Number.parseInt(response.headers.get('content-length') || '', 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      const mbLimit = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
      return {
        success: false,
        code: 'file_too_large',
        error: `This PDF is too large. The limit is ${mbLimit} MB per PDF.`,
      };
    }

    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      const mbLimit = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
      return {
        success: false,
        code: 'file_too_large',
        error: `This PDF is too large (${(buffer.byteLength / (1024 * 1024)).toFixed(1)} MB). The limit is ${mbLimit} MB per PDF.`,
      };
    }

    const bytes = new Uint8Array(buffer);
    if (!hasPdfMagicHeader(bytes)) {
      if (depth === 0) {
        const htmlSnippet = new TextDecoder('utf-8', { fatal: false }).decode(
          bytes.subarray(0, 65_536)
        );
        const embeddedUrl = extractEmbeddedPdfUrlFromHtml(htmlSnippet, response.url || pdfUrl);
        if (embeddedUrl) {
          return fetchPdfInTab(embeddedUrl, maxBytes, 1);
        }
      }
      return {
        success: false,
        code: 'not_pdf',
        error:
          "Couldn't download PDF directly — open the PDF tab first and click Import PDF.",
      };
    }

    return {
      success: true,
      data: {
        base64: bytesToBase64(bytes),
        byteLength: bytes.byteLength,
        filename: filenameFromContentDisposition(response.headers.get('content-disposition')),
      },
    };
  } catch {
    // Likely cross-origin CORS rejection — caller falls back to service-worker fetch
    return {
      success: false,
      code: 'cors_blocked',
      error: 'Cross-origin PDF fetch blocked in tab context.',
    };
  }
}

/**
 * Extract full page context, metadata, Readability Markdown, selection, and classification
 * without mutating `doc`.
 */
export function extractCurrentDocument(
  doc: Document = document,
  url: string = window.location.href
): ExtractedPageData {
  const domain = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return '';
    }
  })();

  const meta = extractPageMetadata(doc, url);
  const proseSignals = collectProseSignals(doc);
  const pageKind = classifyPage({
    url,
    contentType: doc.contentType,
    meta: meta.classifierSignals,
    prose: proseSignals,
    excludedOrigins: getAllowedWebOrigins(),
  });

  // Skip Readability on direct PDF viewer shells (there is no HTML prose to extract)
  const readable =
    pageKind === 'direct_pdf'
      ? {
          excerpt: '',
          content: '',
          contentMarkdown: '',
          readingTimeMinutes: 0,
          usedReadability: false,
        }
      : extractReadableContent(doc, meta.canonicalUrl);

  const title =
    (meta.title && meta.title !== 'Untitled' ? meta.title : undefined) ||
    readable.title ||
    meta.title ||
    'Untitled';

  const author = meta.authorString || readable.byline || undefined;
  const siteName = meta.siteName || readable.siteName || undefined;
  const excerpt = (meta.description || readable.excerpt || '').slice(0, 600);
  const selection =
    typeof window !== 'undefined' ? window.getSelection()?.toString().trim() || '' : '';

  return {
    pageKind,
    url,
    canonicalUrl: meta.canonicalUrl,
    title,
    content: readable.content,
    contentMarkdown: readable.contentMarkdown,
    excerpt,
    readingTimeMinutes: readable.readingTimeMinutes,
    selection,
    pdfUrl: pageKind === 'direct_pdf' ? url : meta.pdfUrl,
    metadata: {
      author,
      description: meta.description || readable.excerpt || undefined,
      domain,
      siteName,
      publishedDate: meta.publishedDate,
    },
    academic: meta.academic,
  };
}

function registerExtractor(): void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
  const globalWindow = window as unknown as Record<string, unknown>;
  if (globalWindow[LISTENER_FLAG]) return;
  globalWindow[LISTENER_FLAG] = true;

  chrome.runtime.onMessage.addListener(
    (
      message: ContentScriptMessage,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (response: MessageResponse) => void
    ) => {
      if (!message || typeof message !== 'object' || !('action' in message)) {
        return false;
      }

      switch (message.action) {
        case 'extractPageData': {
          sendResponse({ success: true, data: extractCurrentDocument() });
          return false;
        }

        case 'getSelection': {
          const selection = window.getSelection()?.toString().trim() || '';
          sendResponse({ success: true, data: selection });
          return false;
        }

        case 'fetchPdfBytes': {
          void fetchPdfInTab(message.url, message.maxBytes).then(sendResponse);
          return true;
        }

        default:
          return false;
      }
    }
  );
}

registerExtractor();
