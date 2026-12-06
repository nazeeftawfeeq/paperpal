/**
 * Native fetch-based API client for the PaperPal Chrome extension.
 *
 * - Authenticates via `Authorization: Token <extensionToken>` stored in `chrome.storage.local`.
 * - Auto-clears local auth on HTTP 401 ONLY when the rejected request used the currently stored token.
 * - Parses structured backend errors (`quota_exceeded`, `ai_unavailable`, `uploads_paused`,
 *   `throttled`, `file_too_large`, `request_too_large`, and `Retry-After`).
 */
import { API_BASE } from '../config';
import type {
  AIConversation,
  ChatWithContentPayload,
  ChatWithContentResponse,
  CitationPayload,
  CitationResponse,
  CitationStyle,
  ClearConversationResponse,
  ClearConversationTarget,
  ClipFromWebPayload,
  ClipFromWebResponse,
  DocumentProcessingStatusItem,
  FolderRecord,
  InPagePillMode,
  LibraryIndex,
  OpenAccessLookupResponse,
  SemanticSearchResponse,
  UploadedDocumentResponse,
  UsageSummary,
  User,
  WebClip,
} from '../types/api';

export const STORAGE_KEYS = {
  TOKEN: 'extensionToken',
  USER: 'user',
  THEME: 'themePreference',
  LAST_FOLDER_ID: 'lastFolderId',
  PILL_MODE: 'inPagePillMode',
  MUTED_ORIGINS: 'mutedOrigins',
  INCLUDE_LIBRARY: 'includeLibrary',
  LAST_LIBRARY_MUTATION_AT: 'lastLibraryMutationAt',
} as const;

// Legacy JWT storage keys cleared on install/connect/disconnect so old tokens never linger.
export const LEGACY_AUTH_KEYS = ['access', 'refresh'] as const;

export type ApiErrorCode =
  | 'unauthorized'
  | 'quota_exceeded'
  | 'ai_unavailable'
  | 'uploads_paused'
  | 'throttled'
  | 'file_too_large'
  | 'request_too_large'
  | 'requires_confirmation'
  | 'network'
  | 'aborted'
  | 'http_error';

export interface ApiErrorOptions {
  status: number;
  code: ApiErrorCode;
  detail: string;
  quota?: string;
  limit?: number;
  used?: number;
  resetsAt?: string;
  retryAfterSeconds?: number;
  reason?: string;
  data?: Record<string, unknown>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly detail: string;
  readonly quota?: string;
  readonly limit?: number;
  readonly used?: number;
  readonly resetsAt?: string;
  readonly retryAfterSeconds?: number;
  readonly reason?: string;
  readonly data?: Record<string, unknown>;

  constructor(options: ApiErrorOptions) {
    super(options.detail);
    this.name = 'ApiError';
    this.status = options.status;
    this.code = options.code;
    this.detail = options.detail;
    this.quota = options.quota;
    this.limit = options.limit;
    this.used = options.used;
    this.resetsAt = options.resetsAt;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.reason = options.reason;
    this.data = options.data;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (isApiError(error)) {
    return error.detail || fallback;
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

/** Parse HTTP `Retry-After` header (delta-seconds or HTTP-date) into positive seconds. */
export function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isNaN(timestamp)) {
    return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
  }
  return undefined;
}

function classifyErrorCode(
  status: number,
  backendCode: unknown,
  data?: Record<string, unknown>
): ApiErrorCode {
  if (typeof backendCode === 'string') {
    switch (backendCode) {
      case 'quota_exceeded':
      case 'ai_unavailable':
      case 'uploads_paused':
      case 'throttled':
      case 'file_too_large':
      case 'request_too_large':
      case 'requires_confirmation':
        return backendCode;
    }
  }
  if (status === 403 && data?.requires_confirmation === true) {
    return 'requires_confirmation';
  }
  if (status === 401) return 'unauthorized';
  if (status === 413) return 'request_too_large';
  if (status === 429) return 'throttled';
  if (status === 503) return 'ai_unavailable';
  return 'http_error';
}

function defaultMessageForStatus(status: number, code: ApiErrorCode): string {
  switch (code) {
    case 'unauthorized':
      return 'Your extension connection was revoked or expired. Please reconnect.';
    case 'quota_exceeded':
      return 'You have reached your PaperPal quota for today.';
    case 'throttled':
      return 'Too many requests. Please wait a moment and try again.';
    case 'ai_unavailable':
      return 'AI features are temporarily unavailable. Please try again later.';
    case 'uploads_paused':
      return 'Uploads are currently paused. Please try again later.';
    case 'file_too_large':
    case 'request_too_large':
      return 'This file is too large for PaperPal.';
    default:
      return status >= 500
        ? 'PaperPal encountered a server error. Please try again.'
        : `Request failed (HTTP ${status}).`;
  }
}

function firstFieldError(data: Record<string, unknown> | undefined): string | undefined {
  if (!data) return undefined;
  for (const [key, value] of Object.entries(data)) {
    if (key === 'code' || key === 'status') continue;
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (Array.isArray(value)) {
      const first = value.find((item) => typeof item === 'string' && item.trim());
      if (typeof first === 'string') return first.trim();
    }
  }
  return undefined;
}

export async function parseErrorResponse(response: Response): Promise<ApiError> {
  const status = response.status;
  let data: Record<string, unknown> | undefined;

  try {
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const parsed: unknown = await response.json();
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        data = parsed as Record<string, unknown>;
      }
    } else {
      const text = await response.text();
      if (text.trim().startsWith('{')) {
        const parsed: unknown = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          data = parsed as Record<string, unknown>;
        }
      }
    }
  } catch {
    // Non-JSON error body (e.g., proxy HTML) — fall back to status defaults
  }

  const code = classifyErrorCode(status, data?.code, data);
  const rawDetail =
    (typeof data?.detail === 'string' && data.detail.trim()) ||
    (typeof data?.error === 'string' && data.error.trim()) ||
    (typeof data?.message === 'string' && data.message.trim()) ||
    firstFieldError(data) ||
    defaultMessageForStatus(status, code);

  const retryHeader = parseRetryAfter(response.headers.get('Retry-After'));
  const retryBody =
    typeof data?.retry_after === 'number' && Number.isFinite(data.retry_after)
      ? Math.max(0, Math.ceil(data.retry_after))
      : undefined;

  return new ApiError({
    status,
    code,
    detail: rawDetail,
    quota: typeof data?.quota === 'string' ? data.quota : undefined,
    limit: typeof data?.limit === 'number' ? data.limit : undefined,
    used: typeof data?.used === 'number' ? data.used : undefined,
    resetsAt: typeof data?.resets_at === 'string' ? data.resets_at : undefined,
    retryAfterSeconds: retryBody ?? retryHeader,
    reason: typeof data?.reason === 'string' ? data.reason : undefined,
    data,
  });
}

// ---------------------------------------------------------------------------
// Storage helpers (`chrome.storage.local`)
// ---------------------------------------------------------------------------

const getToken = async (): Promise<string | null> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.TOKEN]);
  const raw = result[STORAGE_KEYS.TOKEN];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
};

const getStoredUser = async (): Promise<User | null> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.USER]);
  return (result[STORAGE_KEYS.USER] as User | undefined) ?? null;
};

const setAuth = async (token: string, user: User | null): Promise<void> => {
  await chrome.storage.local.remove([...LEGACY_AUTH_KEYS]);
  await chrome.storage.local.set({
    [STORAGE_KEYS.TOKEN]: token.trim(),
    [STORAGE_KEYS.USER]: user,
  });
};

const clearAuth = async (): Promise<void> => {
  await chrome.storage.local.remove([
    STORAGE_KEYS.TOKEN,
    STORAGE_KEYS.USER,
    ...LEGACY_AUTH_KEYS,
  ]);
};

const isPillMode = (value: unknown): value is InPagePillMode =>
  value === 'papers_and_articles' || value === 'academic_only' || value === 'off';

const getPillMode = async (): Promise<InPagePillMode> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.PILL_MODE]);
  const raw = result[STORAGE_KEYS.PILL_MODE];
  return isPillMode(raw) ? raw : 'academic_only';
};

const setPillMode = async (mode: InPagePillMode): Promise<void> => {
  await chrome.storage.local.set({ [STORAGE_KEYS.PILL_MODE]: mode });
};

const getMutedOrigins = async (): Promise<string[]> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.MUTED_ORIGINS]);
  const raw = result[STORAGE_KEYS.MUTED_ORIGINS];
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
};

const addMutedOrigin = async (origin: string): Promise<string[]> => {
  const normalized = origin.trim().toLowerCase();
  if (!normalized) return getMutedOrigins();
  const current = await getMutedOrigins();
  if (current.includes(normalized)) return current;
  const next = [...current, normalized].sort();
  await chrome.storage.local.set({ [STORAGE_KEYS.MUTED_ORIGINS]: next });
  return next;
};

const removeMutedOrigin = async (origin: string): Promise<string[]> => {
  const normalized = origin.trim().toLowerCase();
  const current = await getMutedOrigins();
  const next = current.filter((item) => item !== normalized);
  await chrome.storage.local.set({ [STORAGE_KEYS.MUTED_ORIGINS]: next });
  return next;
};

const getLastFolderId = async (): Promise<number | null> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.LAST_FOLDER_ID]);
  const raw = result[STORAGE_KEYS.LAST_FOLDER_ID];
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null;
};

const setLastFolderId = async (folderId: number | null): Promise<void> => {
  if (folderId === null) {
    await chrome.storage.local.remove([STORAGE_KEYS.LAST_FOLDER_ID]);
  } else {
    await chrome.storage.local.set({ [STORAGE_KEYS.LAST_FOLDER_ID]: folderId });
  }
};

const getLastLibraryMutationAt = async (): Promise<number | null> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.LAST_LIBRARY_MUTATION_AT]);
  const raw = result[STORAGE_KEYS.LAST_LIBRARY_MUTATION_AT];
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : null;
};

const touchLastLibraryMutationAt = async (now: number = Date.now()): Promise<number> => {
  await chrome.storage.local.set({ [STORAGE_KEYS.LAST_LIBRARY_MUTATION_AT]: now });
  return now;
};

export const storage = {
  getToken,
  getStoredUser,
  setAuth,
  clearAuth,
  getPillMode,
  setPillMode,
  getMutedOrigins,
  addMutedOrigin,
  removeMutedOrigin,
  getLastFolderId,
  setLastFolderId,
  getLastLibraryMutationAt,
  touchLastLibraryMutationAt,
};

// ---------------------------------------------------------------------------
// Core fetch transport
// ---------------------------------------------------------------------------

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  /** Override token for validation calls (e.g. `connectWithToken`); skips reading stored token. */
  token?: string;
  signal?: AbortSignal;
}

function buildUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalized}`;
}

/**
 * Execute an authenticated PaperPal API request and return the raw `Response`.
 * Throws `ApiError` on network failure, abort, or non-2xx HTTP responses, and clears
 * stored credentials on 401 only if the rejected request used the currently stored token.
 */
export async function apiFetchRaw(
  path: string,
  options: ApiRequestOptions = {}
): Promise<Response> {
  const headers = new Headers(options.headers);
  let sentAuthHeader = headers.get('Authorization') || '';

  if (!sentAuthHeader) {
    const token = options.token !== undefined ? options.token.trim() : await getToken();
    if (token) {
      sentAuthHeader = `Token ${token}`;
      headers.set('Authorization', sentAuthHeader);
    }
  }

  let body: BodyInit | undefined;
  if (options.body !== undefined) {
    if (
      options.body instanceof FormData ||
      options.body instanceof Blob ||
      options.body instanceof URLSearchParams ||
      typeof options.body === 'string'
    ) {
      body = options.body;
    } else {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      body = JSON.stringify(options.body);
    }
  }

  let response: Response;
  try {
    response = await fetch(buildUrl(path), {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: options.signal,
    });
  } catch (error) {
    if (
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError') ||
      options.signal?.aborted
    ) {
      throw new ApiError({
        status: 0,
        code: 'aborted',
        detail: 'Request cancelled.',
      });
    }
    throw new ApiError({
      status: 0,
      code: 'network',
      detail: 'Could not reach the PaperPal server. Check your connection and try again.',
    });
  }

  if (response.status === 401) {
    const storedToken = await getToken();
    if (storedToken && sentAuthHeader === `Token ${storedToken}`) {
      await clearAuth();
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  return response;
}

/**
 * Execute an authenticated PaperPal API request and parse its JSON response body.
 */
export async function apiFetch<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const response = await apiFetchRaw(path, options);
  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  if (!text) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

// ---------------------------------------------------------------------------
// Domain API clients
// ---------------------------------------------------------------------------

export const authApi = {
  /**
   * Verify a freshly minted or pasted one-time extension token against `/accounts/me/`
   * before persisting it to `chrome.storage.local`.
   */
  connectWithToken: async (rawToken: string): Promise<User> => {
    const token = rawToken.trim();
    if (!token) {
      throw new ApiError({
        status: 400,
        code: 'http_error',
        detail: 'Please enter a valid connection token.',
      });
    }
    const user = await apiFetch<User>('/accounts/me/', { token });
    await setAuth(token, user);
    return user;
  },

  /**
   * Revoke the current extension token on the server and clear local credentials.
   * Always clears local storage even if the token was already revoked or the server is unreachable.
   */
  disconnect: async (): Promise<void> => {
    const token = await getToken();
    try {
      if (token) {
        await apiFetch<void>('/accounts/extension-token/', {
          method: 'DELETE',
          token,
        });
      }
    } catch {
      // Token may already be revoked server-side or backend unreachable; still clear locally.
    } finally {
      await clearAuth();
    }
  },

  getCurrentUser: async (): Promise<User> => {
    const user = await apiFetch<User>('/accounts/me/');
    await chrome.storage.local.set({ [STORAGE_KEYS.USER]: user });
    return user;
  },

  getUsage: async (): Promise<UsageSummary> => {
    return apiFetch<UsageSummary>('/accounts/usage/');
  },
};

export const libraryApi = {
  getLibraryIndex: async (): Promise<LibraryIndex> => {
    return apiFetch<LibraryIndex>('/library/index/');
  },

  searchDocuments: async (
    query: string,
    options?: { limit?: number; folderId?: number | null; includeWebClips?: boolean }
  ): Promise<SemanticSearchResponse> => {
    const body: Record<string, unknown> = {
      query,
      limit: options?.limit ?? 10,
      include_web_clips: options?.includeWebClips ?? true,
    };
    if (options?.folderId) {
      body.folder_id = options.folderId;
    }
    return apiFetch<SemanticSearchResponse>('/library/documents/semantic_search/', {
      method: 'POST',
      body,
    });
  },

  clipFromWeb: async (payload: ClipFromWebPayload): Promise<ClipFromWebResponse> => {
    return apiFetch<ClipFromWebResponse>('/library/documents/clip_from_web/', {
      method: 'POST',
      body: payload,
    });
  },

  uploadDocument: async (
    formData: FormData,
    signal?: AbortSignal
  ): Promise<UploadedDocumentResponse> => {
    return apiFetch<UploadedDocumentResponse>('/library/documents/', {
      method: 'POST',
      body: formData,
      signal,
    });
  },

  getProcessingStatuses: async (ids: number[]): Promise<DocumentProcessingStatusItem[]> => {
    if (ids.length === 0) return [];
    const params = new URLSearchParams({ ids: ids.join(',') });
    const result = await apiFetch<
      DocumentProcessingStatusItem[] | { results?: DocumentProcessingStatusItem[] }
    >(`/library/documents/processing_statuses/?${params.toString()}`);
    return Array.isArray(result) ? result : (result.results ?? []);
  },

  getDocumentCitation: async (
    documentId: number,
    style: CitationStyle = 'apa'
  ): Promise<CitationResponse> => {
    const params = new URLSearchParams({ style });
    return apiFetch<CitationResponse>(
      `/library/documents/${documentId}/citation/?${params.toString()}`
    );
  },

  getWebClips: async (): Promise<WebClip[] | { results: WebClip[] }> => {
    return apiFetch<WebClip[] | { results: WebClip[] }>('/library/web-clips/');
  },

  getWebClip: async (id: number): Promise<WebClip> => {
    return apiFetch<WebClip>(`/library/web-clips/${id}/`);
  },

  updateWebClip: async (
    id: number,
    patch: Partial<Pick<WebClip, 'title' | 'author' | 'site_name' | 'published_date' | 'folder'>>,
    options?: { confirmUnshare?: boolean }
  ): Promise<WebClip> => {
    const suffix = options?.confirmUnshare ? '?confirm_unshare=true' : '';
    return apiFetch<WebClip>(`/library/web-clips/${id}/${suffix}`, {
      method: 'PATCH',
      body: patch,
    });
  },

  deleteWebClip: async (id: number): Promise<void> => {
    await apiFetch<void>(`/library/web-clips/${id}/`, { method: 'DELETE' });
  },

  getWebClipChatHistory: async (id: number, signal?: AbortSignal): Promise<AIConversation[]> => {
    return apiFetch<AIConversation[]>(`/library/web-clips/${id}/chat_history/`, { signal });
  },

  getDocumentChatHistory: async (
    documentId: number,
    signal?: AbortSignal
  ): Promise<AIConversation[]> => {
    const params = new URLSearchParams({ document: String(documentId) });
    const result = await apiFetch<AIConversation[] | { results?: AIConversation[] }>(
      `/library/ai-conversations/?${params.toString()}`,
      { signal }
    );
    return Array.isArray(result) ? result : (result.results ?? []);
  },

  clearConversation: async (
    target: ClearConversationTarget
  ): Promise<ClearConversationResponse> => {
    return apiFetch<ClearConversationResponse>('/library/ai-conversations/clear/', {
      method: 'POST',
      body: target,
    });
  },

  getWebClipByUrl: async (url: string): Promise<WebClip[] | { results: WebClip[] }> => {
    return apiFetch<WebClip[] | { results: WebClip[] }>(
      `/library/web-clips/?url=${encodeURIComponent(url)}`
    );
  },

  lookupOpenAccess: async (doi: string): Promise<OpenAccessLookupResponse> => {
    const params = new URLSearchParams({ doi });
    return apiFetch<OpenAccessLookupResponse>(`/library/open-access/?${params.toString()}`);
  },

  createFolder: async (name: string, parent: number | null = null): Promise<FolderRecord> => {
    return apiFetch<FolderRecord>('/library/folders/', {
      method: 'POST',
      body: { name: name.trim(), parent },
    });
  },

  moveDocument: async (
    id: number,
    folderId: number | null,
    options?: { confirmUnshare?: boolean }
  ): Promise<UploadedDocumentResponse> => {
    const suffix = options?.confirmUnshare ? '?confirm_unshare=true' : '';
    return apiFetch<UploadedDocumentResponse>(`/library/documents/${id}/${suffix}`, {
      method: 'PATCH',
      body: { folder: folderId },
    });
  },
};

export const aiApi = {
  chatWithContent: async (
    payload: ChatWithContentPayload,
    signal?: AbortSignal
  ): Promise<ChatWithContentResponse> => {
    return apiFetch<ChatWithContentResponse>('/library/ai-conversations/chat_with_content/', {
      method: 'POST',
      body: { ...payload, stream: false },
      signal,
    });
  },
};

export const citationsApi = {
  generateCitation: async (payload: CitationPayload): Promise<CitationResponse> => {
    return apiFetch<CitationResponse>('/library/citations/generate-web/', {
      method: 'POST',
      body: payload,
    });
  },
};
