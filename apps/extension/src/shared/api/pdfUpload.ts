/**
 * 1-Click PDF capture, FormData builder, upload, and processing-status tracker.
 *
 * - Fetches PDFs with `credentials: 'include'` (preserves institutional/university access).
 * - Validates `%PDF-` magic header and `limits.max_upload_mb` before uploading.
 * - Attaches authoritative academic metadata trimmed to Django `Document` model constraints.
 * - Polls `/api/v1/library/documents/processing_statuses/?ids=<id>` until `completed`/`failed`,
 *   exposing `isDocumentOpenable(status)` from `metadata` stage onward.
 */
import { extractEmbeddedPdfUrlFromHtml, normalizeDoi } from '../../extract/academicMeta';
import type {
  DocumentProcessingStatusItem,
  UploadedDocumentResponse,
} from '../types/api';
import type { AcademicMetadata } from '../types/messages';
import { ApiError, isApiError, libraryApi } from './client';

export const DEFAULT_MAX_UPLOAD_MB = 25;
const MB = 1024 * 1024;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

export const NOT_PDF_ERROR_MESSAGE =
  "Couldn't download PDF directly — open the PDF tab first and click Import PDF.";

const OPENABLE_STATUSES = new Set([
  'metadata',
  'summarizing',
  'embeddings',
  'terms',
  'completed',
]);

export function isDocumentOpenable(status: string): boolean {
  return OPENABLE_STATUSES.has(status);
}

export function isDocumentTerminal(status: string): boolean {
  return status === 'completed' || status === 'failed';
}

export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PDF_MAGIC.length) return false;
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

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function sanitizePdfFilename(
  title?: string,
  pdfUrl?: string,
  headerFilename?: string
): string {
  const fromHeader = headerFilename?.trim();
  if (fromHeader && fromHeader.length > 0) {
    const cleanedHeader = fromHeader
      .replace(/[\\/:*?"<>|\r\n]+/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleanedHeader) {
      const base = cleanedHeader.replace(/\.pdf$/i, '').slice(0, 96).trim();
      if (base) return `${base}.pdf`;
    }
  }

  const fromTitle = (title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\\/:*?"<>|\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (fromTitle && fromTitle.toLowerCase() !== 'untitled') {
    const base = fromTitle.replace(/\.pdf$/i, '').slice(0, 96).trim();
    if (base) return `${base}.pdf`;
  }

  if (pdfUrl) {
    try {
      const parsed = new URL(pdfUrl);
      const segment = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
      const cleaned = segment
        .replace(/[\\/:*?"<>|\r\n]+/g, '-')
        .replace(/\.pdf$/i, '')
        .slice(0, 96)
        .trim();
      if (cleaned) return `${cleaned}.pdf`;
    } catch {
      // Ignore malformed URL
    }
  }

  return 'paper.pdf';
}

export interface PdfUploadMetadata {
  title: string;
  pageUrl?: string;
  folderId?: number | null;
  author?: string;
  academic?: AcademicMetadata;
  headerFilename?: string;
  pdfUrl?: string;
}

function clampField(value: string | undefined | null, maxLen: number): string {
  if (!value) return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Build a `FormData` payload matching `DocumentSerializer` (`POST /api/v1/library/documents/`),
 * trimming every bibliographic field to its Django model `max_length`.
 */
export function buildPdfUploadFormData(
  bytes: Uint8Array,
  meta: PdfUploadMetadata
): FormData {
  const filename = sanitizePdfFilename(meta.title, meta.pdfUrl, meta.headerFilename);
  const title = clampField(meta.title, 255) || filename.replace(/\.pdf$/i, '') || 'Untitled PDF';

  const formData = new FormData();
  const blobBytes = new Uint8Array(bytes.byteLength);
  blobBytes.set(bytes);
  const blob = new Blob([blobBytes], { type: 'application/pdf' });
  formData.append('file', blob, filename);
  formData.append('title', title);

  if (typeof meta.folderId === 'number' && Number.isInteger(meta.folderId) && meta.folderId > 0) {
    formData.append('folder', String(meta.folderId));
  }

  const academic = meta.academic;
  const extractedTitle = clampField(meta.title, 500);
  if (extractedTitle && extractedTitle.toLowerCase() !== 'untitled') {
    formData.append('extracted_title', extractedTitle);
  }

  const authorRaw =
    (academic?.authors && academic.authors.length > 0 ? academic.authors.join(', ') : undefined) ||
    meta.author;
  const author = clampField(authorRaw, 500);
  if (author) formData.append('author', author);

  const year = academic?.publicationYear;
  if (typeof year === 'number' && Number.isInteger(year) && year >= 1400 && year <= 2100) {
    formData.append('publication_year', String(year));
  }

  const doi = clampField(normalizeDoi(academic?.doi), 100);
  if (doi) formData.append('doi', doi);

  const journal = clampField(academic?.journal, 300);
  if (journal) formData.append('journal', journal);

  const volume = clampField(academic?.volume, 50);
  if (volume) formData.append('volume', volume);

  const issue = clampField(academic?.issue, 50);
  if (issue) formData.append('issue', issue);

  const pages = clampField(academic?.pages, 50);
  if (pages) formData.append('pages', pages);

  const publisher = clampField(academic?.publisher, 300);
  if (publisher) formData.append('publisher', publisher);

  const canonicalUrl = clampField(meta.pageUrl || meta.pdfUrl, 2000);
  if (canonicalUrl && /^https?:\/\//i.test(canonicalUrl)) {
    formData.append('url', canonicalUrl);
  }

  return formData;
}

export class PdfCaptureError extends Error {
  readonly code: 'not_pdf' | 'file_too_large' | 'network' | 'aborted';

  constructor(code: 'not_pdf' | 'file_too_large' | 'network' | 'aborted', message: string) {
    super(message);
    this.name = 'PdfCaptureError';
    this.code = code;
  }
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
 * Fetch PDF bytes directly (e.g. from the background service worker with `<all_urls>`
 * host permission and `credentials: 'include'`) and verify `%PDF-` + size cap.
 * Follows publisher HTML PDF-viewer wrappers (e.g. Wiley/IEEE iframes) up to 1 hop.
 */
export async function fetchPdfBytesWithCredentials(
  pdfUrl: string,
  maxUploadMb: number = DEFAULT_MAX_UPLOAD_MB,
  signal?: AbortSignal,
  depth = 0
): Promise<{ bytes: Uint8Array; filename?: string }> {
  const maxBytes = Math.max(1, maxUploadMb) * MB;

  let response: Response;
  try {
    response = await fetch(pdfUrl, {
      method: 'GET',
      credentials: 'include',
      signal,
    });
  } catch (error) {
    if (
      signal?.aborted ||
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError')
    ) {
      throw new PdfCaptureError('aborted', 'PDF download cancelled.');
    }
    throw new PdfCaptureError('network', NOT_PDF_ERROR_MESSAGE);
  }

  if (!response.ok) {
    throw new PdfCaptureError('not_pdf', NOT_PDF_ERROR_MESSAGE);
  }

  const contentLength = Number.parseInt(response.headers.get('content-length') || '', 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new PdfCaptureError(
      'file_too_large',
      `This PDF is too large. The limit is ${maxUploadMb} MB per PDF.`
    );
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw new PdfCaptureError(
      'file_too_large',
      `This PDF is too large (${(buffer.byteLength / MB).toFixed(1)} MB). The limit is ${maxUploadMb} MB per PDF.`
    );
  }

  const bytes = new Uint8Array(buffer);
  if (!hasPdfMagicHeader(bytes)) {
    if (depth === 0) {
      const htmlSnippet = new TextDecoder('utf-8', { fatal: false }).decode(
        bytes.subarray(0, 65_536)
      );
      const embeddedUrl = extractEmbeddedPdfUrlFromHtml(htmlSnippet, response.url || pdfUrl);
      if (embeddedUrl) {
        return fetchPdfBytesWithCredentials(embeddedUrl, maxUploadMb, signal, 1);
      }
    }
    throw new PdfCaptureError('not_pdf', NOT_PDF_ERROR_MESSAGE);
  }

  return {
    bytes,
    filename: filenameFromContentDisposition(response.headers.get('content-disposition')),
  };
}

/**
 * Validate and upload PDF bytes + preserved metadata to `POST /api/v1/library/documents/`.
 */
export async function uploadPdfBytes(
  bytes: Uint8Array,
  meta: PdfUploadMetadata,
  options?: { maxUploadMb?: number; signal?: AbortSignal }
): Promise<UploadedDocumentResponse> {
  const maxUploadMb = options?.maxUploadMb ?? DEFAULT_MAX_UPLOAD_MB;
  const maxBytes = Math.max(1, maxUploadMb) * MB;

  if (bytes.byteLength > maxBytes) {
    throw new PdfCaptureError(
      'file_too_large',
      `This PDF is too large (${(bytes.byteLength / MB).toFixed(1)} MB). The limit is ${maxUploadMb} MB per PDF.`
    );
  }
  if (!hasPdfMagicHeader(bytes)) {
    throw new PdfCaptureError('not_pdf', NOT_PDF_ERROR_MESSAGE);
  }

  const formData = buildPdfUploadFormData(bytes, meta);
  try {
    return await libraryApi.uploadDocument(formData, options?.signal);
  } catch (error) {
    if (isApiError(error)) {
      throw error;
    }
    throw new ApiError({
      status: 0,
      code: 'network',
      detail: 'Could not upload the PDF to PaperPal. Please try again.',
    });
  }
}

export interface PollProcessingOptions {
  onStatus?: (entry: DocumentProcessingStatusItem) => void;
  signal?: AbortSignal;
  intervalMs?: number;
  maxAttempts?: number;
}

/**
 * Poll `GET /api/v1/library/documents/processing_statuses/?ids=<id>` until the document
 * reaches `completed` or `failed`, or until `signal` aborts / `maxAttempts` is reached.
 */
export async function pollDocumentProcessing(
  documentId: number,
  options: PollProcessingOptions = {}
): Promise<DocumentProcessingStatusItem | null> {
  const intervalMs = options.intervalMs ?? 2000;
  const maxAttempts = options.maxAttempts ?? 90;
  let lastEntry: DocumentProcessingStatusItem | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (options.signal?.aborted) {
      return lastEntry;
    }

    try {
      const entries = await libraryApi.getProcessingStatuses([documentId]);
      const match = entries.find((item) => item.id === documentId);
      if (match) {
        lastEntry = match;
        options.onStatus?.(match);
        if (isDocumentTerminal(match.processing_status)) {
          return match;
        }
      }
    } catch {
      // Transient polling error — keep retrying until maxAttempts or abort
    }

    if (attempt + 1 < maxAttempts) {
      await new Promise<void>((resolve) => {
        if (options.signal?.aborted) {
          resolve();
          return;
        }
        const timer = setTimeout(() => {
          options.signal?.removeEventListener('abort', onAbort);
          resolve();
        }, intervalMs);
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }

  return lastEntry;
}
