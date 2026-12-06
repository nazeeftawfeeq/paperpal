import axios, { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import { decodeAskAIEvent, parseSseBuffer } from "../features/viewer/panels/ai/stream";
import type { Source } from "../features/viewer/panels/ai/citations";
import type { AIConversationData } from "../features/viewer/panels/ai/types";
import {
  canReadApiCsrfCookie,
  getCsrfCookie,
  isCsrfFailure,
  isUnsafeMethod,
  loginRedirectUrl,
  resolveApiOrigin,
  submitProviderRedirectForm,
  type SocialProviderId,
} from "./auth";

declare module "axios" {
  export interface AxiosRequestConfig {
    /** Opt out of automatic 401 -> `/login` hard redirect (used by passive session checks). */
    _skipAuthRedirect?: boolean;
    /** Set on the one retry after a CSRF failure, so it isn't retried again. */
    _csrfRetried?: boolean;
  }
}

export const API_BASE = (import.meta.env.VITE_API_BASE || "/api/v1")
  .trim()
  .replace(/\/+$/, "");

export const API_ORIGIN = resolveApiOrigin(API_BASE);
export const ALLAUTH_BASE = `${API_ORIGIN}/_allauth/browser/v1`;

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
});

/* ---------------- CSRF & session helpers ---------------- */

let cachedCsrfToken: string | null = null;
let csrfPromise: Promise<string> | null = null;

const CSRF_COOKIE_READABLE = canReadApiCsrfCookie(
  API_BASE,
  typeof window === "undefined" ? "" : window.location.origin,
);

/** The API's `csrftoken` cookie, when this page can read it (see `canReadApiCsrfCookie`). */
function apiCsrfCookie(): string | null {
  return CSRF_COOKIE_READABLE ? getCsrfCookie() : null;
}

/** Clear any in-memory CSRF token cache (call after login/logout since Django rotates CSRF). */
export function clearCsrfCache(): void {
  cachedCsrfToken = null;
}

/** Explicitly fetch a fresh CSRF cookie + token from Django (`GET /api/v1/accounts/csrf/`). */
export async function fetchCsrfToken(): Promise<string> {
  if (csrfPromise) return csrfPromise;
  csrfPromise = (async () => {
    try {
      const r = await axios.get<{ csrfToken: string }>(`${API_BASE}/accounts/csrf/`, {
        withCredentials: true,
      });
      const token = apiCsrfCookie() || r.data.csrfToken || "";
      cachedCsrfToken = token || null;
      return token;
    } finally {
      csrfPromise = null;
    }
  })();
  return csrfPromise;
}

/** Return the current CSRF token from cookie, or fetch `/accounts/csrf/` once if absent. */
export async function ensureCsrfToken(): Promise<string> {
  const fromCookie = apiCsrfCookie();
  if (fromCookie) {
    cachedCsrfToken = fromCookie;
    return fromCookie;
  }
  if (cachedCsrfToken) return cachedCsrfToken;
  return await fetchCsrfToken();
}

function redirectToLogin(): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname === "/login") return;
  window.location.replace(loginRedirectUrl(window.location.pathname, window.location.search));
}

/* ---------------- Axios interceptors ---------------- */

// Attach X-CSRFToken header on unsafe methods (POST, PUT, PATCH, DELETE)
api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  if (isUnsafeMethod(config.method)) {
    const csrf = await ensureCsrfToken();
    if (csrf) {
      config.headers = AxiosHeaders.from(config.headers);
      config.headers.set("X-CSRFToken", csrf);
    }
  }
  return config;
});

// Redirect to /login on 401 unless the request explicitly opted out
api.interceptors.response.use(
  (res) => res,
  (error: AxiosError) => {
    if (error.response?.status === 401 && !error.config?._skipAuthRedirect) {
      redirectToLogin();
    }
    // The cached token can go stale (e.g. signing in again in another tab rotates the cookie);
    // fetch a fresh one and retry once.
    const config = error.config;
    if (config && !config._csrfRetried && isCsrfFailure(error.response?.status, error.response?.data)) {
      config._csrfRetried = true;
      clearCsrfCache();
      return fetchCsrfToken().then(() => api.request(config));
    }
    return Promise.reject(error);
  },
);

/* ---------------- Types ---------------- */

export type User = {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  date_joined: string;
  is_staff?: boolean;
  providers?: string[];
};

export type Document = {
  id: number;
  title: string;
  file: string;
  file_url: string;
  mime: string;
  size_bytes: number;
  page_count: number;
  owner: string;
  owner_display_name?: string;
  created_at: string;
  updated_at: string;
  folder?: number | null;
  folder_path?: string;
  // Sharing fields:
  is_shared?: boolean;
  share_count?: number;
  my_role?: 'owner' | 'viewer' | 'commenter' | 'editor' | null;
  is_in_shared_folder?: boolean;
  share_info?: {
    shared_by: string;
    shared_by_display_name?: string | null;
    shared_by_email: string;
    role: string;
    shared_at: string;
    message?: string;
  };
  // Processing fields:
  processing_status?: 'pending' | 'extracting' | 'ocr' | 'metadata' | 'summarizing' | 'embeddings' | 'completed' | 'failed';
  processing_progress?: number;
  processing_error?: string;
  /** What processing left out on purpose (page cap, OCR quota, AI paused). */
  processing_note?: string;
  /** The AI steps were skipped (AI was off or over budget); retry_processing runs them later. */
  ai_skipped?: boolean;
  processed_at?: string;
  summary?: string;
  /** Starter questions generated for this paper (shown when AI chat is empty). */
  suggested_questions?: string[];
  extracted_title?: string;
  author?: string;
  publication_year?: number;
  was_ocr_processed?: boolean;
  // Citation fields:
  doi?: string;
  journal?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  url?: string;
  publisher?: string;
  /** A few of its technical terms (the AI tab suggests asking about one). */
  key_terms?: string[];
};

export type SearchResult = Document & {
  similarity_score: number;
  matching_chunks: Array<{ text: string; page_number: number }>;
  best_page: number;
};

export type WebClip = {
  id: number;
  owner: string;
  owner_display_name?: string;
  url: string;
  title: string;
  author: string;
  domain: string;
  site_name: string;
  published_date: string;
  excerpt: string;
  reading_time_minutes: number;
  folder: number | null;
  folder_path?: string | null;
  extracted_text?: string;
  content_markdown?: string;
  summary: string;
  created_at: string;
  last_accessed: string;
  access_count: number;
  has_embeddings: boolean;
  processing_status?: NonNullable<Document["processing_status"]>;
  my_role?: IndexRole | null;
  is_shared?: boolean;
};

export type WebClipPatch = Partial<{
  title: string;
  author: string;
  site_name: string;
  published_date: string;
  folder: number | null;
}>;

export interface WebClipRelatedDocument {
  id: number;
  title: string;
  extracted_title?: string;
  type: "document";
  similarity_score: number;
  best_page?: number;
  excerpt?: string;
}

export interface WebClipConversation {
  id: number;
  user_question: string;
  ai_response: string;
  cited_text?: string;
  sources?: Source[];
  related_documents?: WebClipRelatedDocument[];
  ai_model?: string;
  token_count?: number | null;
  created_at: string;
}

export type WebClipSearchResult = {
  web_clip: WebClip;
  similarity_score: number;
  matching_chunks: Array<{ text: string }>;
};

export type CombinedSearchResult = {
  type: 'document' | 'web_clip';
  id: number;
  title: string;
  url?: string;
  domain?: string;
  author?: string;
  created_at: string;
  similarity_score: number;
  matching_chunks: Array<{ text: string; page_number?: number }>;
  best_page?: number;
  page_count?: number;
  publication_year?: number;
  folder_path?: string;
  extracted_title?: string;
};
/**
 * An annotation (`/library/annotations/`). Geometry is in page space: unscaled PDF points
 * from the top-left of the page as displayed, y down (see backend `library.models.Annotation`).
 */
export type AnnotationKind =
  | "highlight" | "underline" | "strikeout" | "squiggly" | "area" | "ink" | "ink_highlight" | "note" | "freetext";
export type Rect = [number, number, number, number];
export type Point = [number, number];
export type InkStroke = { points: Point[]; width: number };
export interface AnnotationAuthor {
  id: number;
  username: string;
  first_name?: string;
  last_name?: string;
}
export interface AnnotationComment {
  id: number;
  annotation: number;
  user: AnnotationAuthor;
  body: string;
  created_at: string;
  edited_at: string | null;
}
export interface Annotation {
  id: number;
  /** The engine's annotation name (`nm`); stable across reloads. */
  client_id: string;
  document: number;
  user: AnnotationAuthor;
  kind: AnnotationKind;
  page_index: number;
  rects: Rect[];
  ink: InkStroke[];
  /** The quoted text under a text markup annotation. */
  text: string;
  /** The author's comment; for a text box (`freetext`), the text in the box. */
  comment: string;
  color: string;
  /** A text box's font size in points; null for every other kind. */
  font_size: number | null;
  /** The author's tags, by name. */
  tags: string[];
  /** When and by whom the discussion thread was resolved (null while open). */
  resolved_at: string | null;
  resolved_by: AnnotationAuthor | null;
  /** Replies in this annotation's discussion thread, oldest first. */
  comments: AnnotationComment[];
  sort_key: string;
  created_at: string;
  updated_at: string;
}
export type AnnotationCreate = Pick<
  Annotation,
  "client_id" | "document" | "kind" | "page_index" | "rects" | "ink" | "text" | "comment" | "color" | "font_size"
> & { tags?: string[] };
/**
 * What a PATCH may change. The document, client id and page are fixed, and the kind too,
 * except that text markup can become another text markup kind.
 */
export type AnnotationPatch = Pick<Annotation, "kind" | "rects" | "ink" | "comment" | "color" | "font_size">;

export type Folder = {
  id: number;
  name: string;
  parent: number | null;
  path: string;
  children_count: number;
  documents_count: number;
  web_clips_count?: number;
  owner?: string;
  owner_display_name?: string;
  created_at: string;
  // NEW FIELDS:
  is_shared?: boolean;
  share_count?: number;
  my_role?: 'owner' | 'viewer' | 'commenter' | 'editor' | null;
  share_info?: {
    shared_by: string;
    shared_by_display_name?: string | null;
    shared_by_email: string;
    role: string;
    shared_at: string;
    message?: string;
  };
};

/* ---------------- Library Index (GET /library/index/) ---------------- */

export type IndexRole = "owner" | "commenter" | "viewer";

export interface IndexFolder {
  id: number;
  name: string;
  /** `null` when top-level or when the parent folder is not visible to the requester. */
  parent: number | null;
  my_role: IndexRole;
  is_shared: boolean;
  /** `null` when owned; owner's display name otherwise. */
  owner_name: string | null;
  /** `Folder.created_at` when owned; `FolderShare.created_at` when shared. */
  created_at: string;
}

export interface IndexDocument {
  id: number;
  title: string;
  extracted_title: string;
  author: string;
  publication_year: number | null;
  journal: string;
  doi: string;
  url?: string;
  /** `null` when at root or when the folder is not visible to the requester. */
  folder: number | null;
  /** `Document.created_at` when owned; `DocumentShare.created_at` when shared. */
  created_at: string;
  updated_at: string;
  my_role: IndexRole;
  is_shared: boolean;
  owner_name: string | null;
  processing_status: NonNullable<Document["processing_status"]>;
  ai_skipped: boolean;
  processing_error: string;
  page_count: number;
  size_bytes: number;
  last_read_at: string | null;
  /** 1-based page number (`ReadingState.page_index + 1`), or `null` if unread. */
  last_read_page: number | null;
  annotation_count: number;
  has_note: boolean;
}

export interface IndexWebClip {
  id: number;
  url: string;
  title: string;
  author: string;
  domain: string;
  site_name: string;
  published_date: string;
  excerpt: string;
  reading_time_minutes: number;
  /** `null` when at root or when the folder is not visible to the requester. */
  folder: number | null;
  /** `WebClip.created_at` when owned; `WebClipShare.created_at` when shared. */
  created_at: string;
  my_role: IndexRole;
  is_shared: boolean;
  owner_name: string | null;
  processing_status: NonNullable<Document["processing_status"]>;
  has_embeddings: boolean;
}

export interface LibraryIndex {
  generated_at: string;
  folders: IndexFolder[];
  documents: IndexDocument[];
  web_clips?: IndexWebClip[];
}

export async function getLibraryIndex(signal?: AbortSignal): Promise<LibraryIndex> {
  const r = await api.get<LibraryIndex>("/library/index/", { signal });
  return {
    ...r.data,
    web_clips: r.data.web_clips ?? [],
  };
}


/* ---------------- Auth & Extension Token endpoints ---------------- */

export interface AllauthSocialProvider {
  id: string;
  name: string;
  flows?: string[];
}

export interface AllauthConfig {
  socialaccount?: {
    providers?: AllauthSocialProvider[];
  };
}

export interface ExtensionTokenInfo {
  id: number;
  token_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export interface MintedExtensionToken {
  id: number;
  token: string;
  token_prefix: string;
  created_at: string;
}

export async function me(): Promise<User> {
  const r = await api.get<User>("/accounts/me/", { _skipAuthRedirect: true });
  return r.data;
}

export async function updateProfile(patch: {
  first_name?: string;
  last_name?: string;
}): Promise<User> {
  const r = await api.patch<User>("/accounts/me/", patch);
  return r.data;
}

export async function deleteAccount(): Promise<void> {
  await api.delete("/accounts/me/", { _skipAuthRedirect: true });
  clearCsrfCache();
}

/* ---------------- Usage & limits (GET /accounts/usage/) ---------------- */

export interface QuotaUsage {
  used: number;
  /** null: unlimited (staff). */
  limit: number | null;
  remaining: number | null;
  /** "day" quotas reset at `UsageSummary.resets_at` (00:00 UTC); "total" ones don't. */
  period: "day" | "total";
  unit?: "bytes";
}

export type QuotaName = "ai_questions" | "voice" | "clips" | "documents" | "storage" | "ocr_pages";

export interface UsageSummary {
  date: string;
  resets_at: string;
  exempt: boolean;
  /** The demo account: one pool shared by every visitor. */
  shared_pool: boolean;
  ai: { enabled: boolean; reason: "disabled" | "budget" | null; message: string | null };
  uploads: { enabled: boolean; reason: "disabled" | "storage_full" | null; message: string | null };
  quotas: Record<QuotaName, QuotaUsage>;
  limits: {
    max_upload_mb: number;
    max_bulk_files: number;
    /** PDF megabytes per `bulk_upload` request (folder uploads are split to fit). */
    max_bulk_mb: number;
    max_pages_per_doc: number;
    max_query_chars: number;
    max_voice_seconds: number;
    max_voice_mb: number;
  };
  /** Staff only: what the whole site spent today. */
  budget?: { spent_usd: number; limit_usd: number };
}

/** Today's usage and limits for the signed-in user, and whether AI and uploads are on. */
export async function getUsage(): Promise<UsageSummary> {
  const r = await api.get<UsageSummary>("/accounts/usage/");
  return r.data;
}

export { apiErrorMessage } from "./errors";

export async function logout(): Promise<void> {
  await api.post("/accounts/logout/", undefined, { _skipAuthRedirect: true });
  clearCsrfCache();
}

export async function demoLogin(turnstileToken?: string): Promise<User> {
  const payload = turnstileToken ? { turnstile_token: turnstileToken } : {};
  const r = await api.post<User>("/accounts/demo-login/", payload, {
    _skipAuthRedirect: true,
  });
  // Django rotates the CSRF cookie on login; refresh our cache for subsequent unsafe calls.
  clearCsrfCache();
  void fetchCsrfToken().catch(() => undefined);
  return r.data;
}

export async function getAllauthConfig(): Promise<AllauthConfig> {
  const r = await axios.get<{ data?: AllauthConfig }>(`${ALLAUTH_BASE}/config`, {
    withCredentials: true,
  });
  return r.data?.data ?? {};
}

/**
 * Begin an OAuth flow via django-allauth's headless browser redirect endpoint.
 * Uses a real HTML form POST with `csrfmiddlewaretoken` so the browser follows the 302 redirect.
 */
export async function startSocialLogin(
  provider: SocialProviderId,
  callbackUrl: string,
): Promise<void> {
  const csrfToken = await ensureCsrfToken();
  submitProviderRedirectForm({
    action: `${ALLAUTH_BASE}/auth/provider/redirect`,
    provider,
    callbackUrl,
    csrfToken,
    process: "login",
  });
}

export async function listExtensionTokens(): Promise<ExtensionTokenInfo[]> {
  const r = await api.get<ExtensionTokenInfo[]>("/accounts/extension-token/");
  return r.data;
}

export async function mintExtensionToken(): Promise<MintedExtensionToken> {
  const r = await api.post<MintedExtensionToken>("/accounts/extension-token/");
  return r.data;
}

export async function revokeAllExtensionTokens(): Promise<{ revoked: number }> {
  const r = await api.delete<{ revoked: number }>("/accounts/extension-token/");
  return r.data;
}

export async function revokeExtensionToken(id: number): Promise<void> {
  await api.delete(`/accounts/extension-token/${id}/`);
}

/* ---------------- Documents ---------------- */

export async function listDocuments() {
  const r = await api.get<Document[]>("/library/documents/");
  return r.data;
}

export async function uploadDocument(title: string, file: File) {
  const form = new FormData();
  form.append("title", title);
  form.append("file", file);
  const r = await api.post<Document>("/library/documents/", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return r.data;
}

export interface UploadRequestOptions {
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}

export async function uploadDocumentToFolder(
  title: string,
  file: File,
  folderId: number | null,
  options?: UploadRequestOptions,
) {
  const form = new FormData();
  form.append("title", title);
  form.append("file", file);
  // Only append folder field if folderId is not null
  if (folderId !== null) {
    form.append("folder", String(folderId));
  }
  const r = await api.post<Document>("/library/documents/", form, {
    headers: { "Content-Type": "multipart/form-data" },
    signal: options?.signal,
    onUploadProgress: options?.onProgress
      ? (e) => options.onProgress?.(e.loaded, e.total ?? 0)
      : undefined,
  });
  return r.data;
}

export async function getDocument(id: number, signal?: AbortSignal) {
  const r = await api.get<Document>(`/library/documents/${id}/`, { signal });
  return r.data;
}

/** One entry of `processingStatuses` (`title` is the extracted title once known, else the title). */
export interface ProcessingStatusEntry {
  id: number;
  status: NonNullable<Document["processing_status"]>;
  progress: number;
  error: string;
  note: string;
  ai_skipped: boolean;
  title: string;
}

/** Many documents' processing state at once (at most 50 ids). `missing`: gone or not visible. */
export async function getProcessingStatuses(ids: number[], signal?: AbortSignal) {
  const r = await api.get<{ statuses: ProcessingStatusEntry[]; missing: number[] }>(
    "/library/documents/processing_statuses/",
    { params: { ids: ids.join(",") }, signal },
  );
  return r.data;
}

export async function retryDocumentProcessing(id: number) {
  const r = await api.post<{
    status: string;
    progress: number;
    message: string;
  }>(`/library/documents/${id}/retry_processing/`);
  return r.data;
}

export async function cancelDocumentProcessing(id: number) {
  const r = await api.post<{
    message: string;
  }>(`/library/documents/${id}/cancel_processing/`);
  return r.data;
}

export async function deleteDocument(id: number) {
  await api.delete(`/library/documents/${id}/`);
}

export async function renameDocument(id: number, title: string) {
  const r = await api.patch<Document>(`/library/documents/${id}/`, { title });
  return r.data;
}

export type DocumentMetadataPatch = Partial<{
  extracted_title: string;
  author: string;
  publication_year: number | null;
  doi: string;
  journal: string;
  volume: string;
  issue: string;
  pages: string;
  url: string;
  publisher: string;
}>;

export async function updateDocumentMetadata(id: number, patch: DocumentMetadataPatch) {
  const r = await api.patch<Document>(`/library/documents/${id}/`, patch);
  return r.data;
}

export async function moveDocument(
  id: number,
  destFolderId: number | null,
  options?: { confirm_unshare?: boolean }
) {
  const params = options?.confirm_unshare ? { confirm_unshare: 'true' } : {};
  const r = await api.patch<Document>(
    `/library/documents/${id}/`,
    { folder: destFolderId },
    { params }
  );
  return r.data;
}

export async function semanticSearch(
  query: string,
  folderId?: number | null,
  limit?: number,
  signal?: AbortSignal,
) {
  const r = await api.post<{
    count: number;
    documents: SearchResult[];
    web_clips: WebClipSearchResult[];
  }>(
    '/library/documents/semantic_search/',
    {
      query,
      folder_id: folderId,
      limit: limit || 20,
      include_web_clips: true,
    },
    { signal },
  );

  // Transform the response into a combined array
  const documentResults: CombinedSearchResult[] = r.data.documents.map(doc => ({
    type: 'document' as const,
    id: doc.id,
    title: doc.title,
    extracted_title: doc.extracted_title,
    author: doc.author,
    publication_year: doc.publication_year,
    page_count: doc.page_count,
    folder_path: doc.folder_path,
    created_at: doc.created_at,
    similarity_score: doc.similarity_score,
    matching_chunks: doc.matching_chunks,
    best_page: doc.best_page,
  }));

  const webClipResults: CombinedSearchResult[] = r.data.web_clips.map(item => ({
    type: 'web_clip' as const,
    id: item.web_clip.id,
    title: item.web_clip.title,
    url: item.web_clip.url,
    domain: item.web_clip.domain,
    author: item.web_clip.author,
    created_at: item.web_clip.created_at,
    similarity_score: item.similarity_score,
    matching_chunks: item.matching_chunks,
  }));

  // Combine and sort by similarity
  const combinedResults = [...documentResults, ...webClipResults]
    .sort((a, b) => b.similarity_score - a.similarity_score);

  return {
    count: r.data.count,
    results: combinedResults,
  };
}

/* ---------------- Folders ---------------- */

export async function listFolders(
  parentId?: number | null,
  viewMode?: "all" | "home" | "shared-by-me" | "shared-with-me" | "webclips"
) {
  const parent = parentId === null ? "null" : parentId?.toString() ?? undefined;
  const params: Record<string, string> = parent ? { parent } : {};

  // Only add the view param for shared-with-me (shared-by-me will be implemented later)
  if (viewMode === "shared-with-me") {
    params.view = "shared-with-me";
  }

  const r = await api.get<Folder[]>("/library/folders/", { params });
  return r.data;
}

export async function createFolder(name: string, parent?: number | null) {
  const r = await api.post<Folder>("/library/folders/", {
    name,
    parent: parent ?? null,
  });
  return r.data;
}

export async function renameFolder(id: number, name: string) {
  const r = await api.patch<Folder>(`/library/folders/${id}/`, { name });
  return r.data;
}

export async function deleteFolder(id: number) {
  await api.delete(`/library/folders/${id}/`);
}

/** Like moveDocument: a move that would unshare the folder tree fails with 403
 *  `requires_confirmation` until it is repeated with `confirm_unshare`. */
export async function moveFolder(
  id: number,
  parentId: number | null,
  options?: { confirm_unshare?: boolean }
) {
  const params = options?.confirm_unshare ? { confirm_unshare: "true" } : {};
  const r = await api.patch<Folder>(
    `/library/folders/${id}/`,
    { parent: parentId },
    { params }
  );
  return r.data;
}

export async function getFolder(id: number) {
  const r = await api.get<Folder>(`/library/folders/${id}/`);
  return r.data;
}

export async function listDocumentsByFolder(
  folderId?: number | null,
  viewMode?: "all" | "home" | "shared-by-me" | "shared-with-me" | "webclips"
) {
  const folder = folderId === null ? "null" : folderId?.toString() ?? undefined;
  const params: Record<string, string> = folder ? { folder } : {};

  if (viewMode === "shared-with-me") {
    params.view = "shared-with-me";
  } else if (viewMode === "all") {
    params.view = "all";
  }

  const r = await api.get<Document[]>("/library/documents/", { params });
  return r.data;
}

/* ---------------- Bulk upload ---------------- */

export async function bulkUpload(
  files: File[],
  paths: string[],
  rootFolderId: number | null,
  options?: UploadRequestOptions,
) {
  const form = new FormData();
  files.forEach((f) => form.append("files", f));
  paths.forEach((p) => form.append("paths", p));
  form.append(
    "root_folder_id",
    rootFolderId === null ? "null" : String(rootFolderId)
  );
  const r = await api.post<{
    /** `index` is the position of the file in `files`. */
    created: Array<{ id: number; title: string; folder: number | null; index: number }>;
    /** Files not uploaded and why (`code`: file_too_large, quota_exceeded, uploads_unavailable). */
    skipped: Array<{ name: string; reason: string; code?: string }>;
    count: number;
  }>(
    "/library/documents/bulk_upload/",
    form,
    {
      headers: { "Content-Type": "multipart/form-data" },
      signal: options?.signal,
      onUploadProgress: options?.onProgress
        ? (e) => options.onProgress?.(e.loaded, e.total ?? 0)
        : undefined,
    }
  );
  return r.data;
}

/* ---------------- Annotations ---------------- */

export async function listAnnotations(documentId: number) {
  const r = await api.get<Annotation[]>("/library/annotations/", { params: { document_id: documentId } });
  return r.data;
}

export async function createAnnotation(data: AnnotationCreate) {
  const r = await api.post<Annotation>("/library/annotations/", data);
  return r.data;
}

export async function updateAnnotation(id: number, data: Partial<AnnotationPatch> & { tags?: string[] }) {
  const r = await api.patch<Annotation>(`/library/annotations/${id}/`, data);
  return r.data;
}

export async function deleteAnnotation(id: number) {
  await api.delete(`/library/annotations/${id}/`);
}

export async function bulkDeleteAnnotations(ids: number[]) {
  await api.post("/library/annotations/bulk_delete/", { ids });
}

/* ---------------- Annotation comment threads ---------------- */

export async function listAnnotationComments(annotationId: number) {
  const r = await api.get<AnnotationComment[]>(`/library/annotations/${annotationId}/comments/`);
  return r.data;
}

export async function createAnnotationComment(annotationId: number, body: string) {
  const r = await api.post<AnnotationComment>(`/library/annotations/${annotationId}/comments/`, { body });
  return r.data;
}

export async function updateAnnotationComment(annotationId: number, commentId: number, body: string) {
  const r = await api.patch<AnnotationComment>(`/library/annotations/${annotationId}/comments/${commentId}/`, { body });
  return r.data;
}

export async function deleteAnnotationComment(annotationId: number, commentId: number) {
  await api.delete(`/library/annotations/${annotationId}/comments/${commentId}/`);
}

export async function resolveAnnotation(annotationId: number, resolved: boolean) {
  const r = await api.post<Annotation>(`/library/annotations/${annotationId}/resolve/`, { resolved });
  return r.data;
}

/** One of the user's own annotation tags. Tags are made by naming them on an annotation. */
export interface AnnotationTag {
  id: number;
  name: string;
  annotation_count: number;
  created_at: string;
}

export async function listTags() {
  const r = await api.get<AnnotationTag[]>("/library/tags/");
  return r.data;
}

export async function renameTag(id: number, name: string) {
  const r = await api.patch<AnnotationTag>(`/library/tags/${id}/`, { name });
  return r.data;
}

export async function deleteTag(id: number) {
  await api.delete(`/library/tags/${id}/`);
}

/** What an annotation colour means to the user ("Important"), Zotero-style. */
export interface ColorLabel {
  color: string;
  label: string;
  default_label: string;
  is_default: boolean;
}

export async function getColorLabels() {
  const r = await api.get<ColorLabel[]>("/library/color-labels/");
  return r.data;
}

/** Rename a colour; a blank label puts its default back. Answers with every colour. */
export async function setColorLabel(color: string, label: string) {
  const r = await api.put<ColorLabel[]>("/library/color-labels/", { color, label });
  return r.data;
}

/* ---------------- Reading state ---------------- */

/** How the viewer sizes pages: a fixed level, or a fit mode that re-fits on any screen. */
export type ZoomModeName = "custom" | "automatic" | "fit-width" | "fit-page";

/**
 * Where the user last was in a document (`documents/<id>/reading-state/`), private to them.
 * `position_x`/`position_y` are the point of the page at the view's top-left, as fractions
 * of the page (the engine's anchor). `zoom` is the level used when `zoom_mode` is `custom`.
 */
export interface ReadingState {
  page_index: number;
  position_x: number;
  position_y: number;
  zoom: number;
  zoom_mode: ZoomModeName;
  rotation: 0 | 90 | 180 | 270;
  updated_at?: string;
}

/** The saved state, or null when the user has never opened the document (204). */
export async function getReadingState(documentId: number): Promise<ReadingState | null> {
  const r = await api.get<ReadingState | "">(`/library/documents/${documentId}/reading-state/`);
  return r.status === 204 || !r.data ? null : r.data;
}

export async function saveReadingState(documentId: number, state: ReadingState) {
  const r = await api.put<ReadingState>(`/library/documents/${documentId}/reading-state/`, state);
  return r.data;
}

/**
 * The same save, for when the page is going away (tab closed, reload): `keepalive` lets the
 * request finish after the page is gone, which axios can't do. Best effort, with the session cookie
 * and the CSRF token already known (warmed up by `UserContext`).
 */
export function saveReadingStateOnExit(documentId: number, state: ReadingState) {
  const csrf = apiCsrfCookie() || cachedCsrfToken;
  if (!csrf) return;
  void fetch(`${API_BASE}/library/documents/${documentId}/reading-state/`, {
    method: "PUT",
    credentials: "include",
    keepalive: true,
    headers: { "X-CSRFToken": csrf, "Content-Type": "application/json" },
    body: JSON.stringify(state),
  }).catch(() => undefined);
}

/* ---------------- Document note (private notebook) ---------------- */

/** One user's private rich-text notebook for one document (`documents/<id>/note/`). */
export interface DocumentNote {
  id: number;
  document: number;
  content: Record<string, unknown>;
  content_text: string;
  created_at: string;
  updated_at: string;
}

/** The saved notebook, or null when the user hasn't written one yet (204). */
export async function getDocumentNote(documentId: number): Promise<DocumentNote | null> {
  const r = await api.get<DocumentNote | "">(`/library/documents/${documentId}/note/`);
  return r.status === 204 || !r.data ? null : r.data;
}

export async function saveDocumentNote(documentId: number, content: Record<string, unknown>) {
  const r = await api.put<DocumentNote>(`/library/documents/${documentId}/note/`, { content });
  return r.data;
}

/** Best-effort save on page hide/unload using keepalive fetch with session + CSRF cookie. */
export function saveDocumentNoteOnExit(documentId: number, content: Record<string, unknown>) {
  const csrf = apiCsrfCookie() || cachedCsrfToken;
  if (!csrf) return;
  void fetch(`${API_BASE}/library/documents/${documentId}/note/`, {
    method: "PUT",
    credentials: "include",
    keepalive: true,
    headers: { "X-CSRFToken": csrf, "Content-Type": "application/json" },
    body: JSON.stringify({ content }),
  }).catch(() => undefined);
}



export async function listSharedWithMe() {
  const r = await api.get("/library/shared/with-me/");
  return r.data;
}
export async function listSharedByMe() {
  const r = await api.get("/library/shared/by-me/");
  return r.data;
}
export type ShareRole = "viewer" | "commenter";

export type ShareUser = {
  id: number;
  username: string;
  email?: string;
  first_name?: string;
  last_name?: string;
};

export type ShareRecord = {
  id: number;
  folder?: number;
  document?: number;
  user: ShareUser;
  role: ShareRole;
  can_reshare: boolean;
  created_by?: ShareUser | null;
  created_at?: string;
};

export async function listFolderShares(folderId: number, signal?: AbortSignal): Promise<ShareRecord[]> {
  const r = await api.get<ShareRecord[]>(`/library/folder-shares/?folder=${folderId}`, { signal });
  return r.data;
}
export async function listDocumentShares(docId: number, signal?: AbortSignal): Promise<ShareRecord[]> {
  const r = await api.get<ShareRecord[]>(`/library/document-shares/?document=${docId}`, { signal });
  return r.data;
}
export async function createFolderShare(payload: { folder: number; user_id: number; role: string; can_reshare?: boolean; }): Promise<ShareRecord> {
  const r = await api.post<ShareRecord>(`/library/folder-shares/`, payload);
  return r.data;
}
export async function createDocumentShare(payload: { document: number; user_id: number; role: string; can_reshare?: boolean; }): Promise<ShareRecord> {
  const r = await api.post<ShareRecord>(`/library/document-shares/`, payload);
  return r.data;
}
export async function updateShare(kind: "folder" | "document", id: number, patch: Partial<{ role: string; can_reshare: boolean; }>) {
  const base = kind === "folder" ? "folder-shares" : "document-shares";
  const r = await api.patch(`/library/${base}/${id}/`, patch);
  return r.data;
}
export async function deleteShare(kind: "folder" | "document", id: number) {
  const base = kind === "folder" ? "folder-shares" : "document-shares";
  await api.delete(`/library/${base}/${id}/`);
}

export async function removeMyShareAccess(kind: "folder" | "document" | "web_clip", itemId: number) {
  // Use the dedicated backend endpoint to remove current user's own share
  const base =
    kind === "folder"
      ? "folder-shares"
      : kind === "document"
        ? "document-shares"
        : "web-clip-shares";
  const itemKey =
    kind === "folder" ? "folder" : kind === "document" ? "document" : "web-clip";

  await api.delete(`/library/${base}/${itemKey}/${itemId}/remove-my-access/`);
}

/** Finds users by exact email address (case-insensitive). Emails are never returned. */
export async function searchUsers(q: string) {
  const r = await api.get("/accounts/users/search/", { params: { q } });
  return r.data as Array<{ id: number; username: string; first_name?: string; last_name?: string }>;
}

/* ---------------- Export ---------------- */

export async function deleteExport(taskId: string) {
  await api.delete(`/library/exports/${taskId}/delete/`);
}

export async function cancelExport(taskId: string) {
  await api.post(`/library/exports/${taskId}/cancel/`);
}

/* ---------------- Citations ---------------- */

export type CitationStyle = 'apa' | 'mla' | 'chicago' | 'ieee' | 'harvard' | 'bibtex';

export type CitationResponse = {
  citation: string;
  style: string;
  citations?: Partial<Record<CitationStyle, string>>;
};

export async function getCitation(docId: number, style: CitationStyle = 'apa'): Promise<CitationResponse> {
  const r = await api.get<CitationResponse>(`/library/documents/${docId}/citation/`, {
    params: { style }
  });
  return r.data;
}

/* ---------------- Articles (Web Clips) ---------------- */

export async function listWebClips() {
  const r = await api.get<WebClip[]>('/library/web-clips/');
  return r.data;
}

export async function getWebClip(id: number, signal?: AbortSignal): Promise<WebClip> {
  const r = await api.get<WebClip>(`/library/web-clips/${id}/`, { signal });
  return r.data;
}

export async function updateWebClip(
  id: number,
  patch: WebClipPatch,
  options?: { confirmUnshare?: boolean },
): Promise<WebClip> {
  const params = options?.confirmUnshare ? { confirm_unshare: "true" } : {};
  const r = await api.patch<WebClip>(`/library/web-clips/${id}/`, patch, { params });
  return r.data;
}

export async function deleteWebClip(id: number) {
  await api.delete(`/library/web-clips/${id}/`);
}

export async function getWebClipChatHistory(
  id: number,
  signal?: AbortSignal,
): Promise<WebClipConversation[]> {
  const r = await api.get<WebClipConversation[]>(`/library/web-clips/${id}/chat_history/`, {
    signal,
  });
  return r.data;
}

export async function generateWebCitation(payload: {
  url: string;
  title: string;
  author?: string;
  publication_date?: string;
  access_date?: string;
  site_name?: string;
  journal?: string;
  doi?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  style?: CitationStyle;
}): Promise<CitationResponse> {
  const r = await api.post<CitationResponse>("/library/citations/generate-web/", payload);
  return r.data;
}

export interface AskWebClipStreamParams {
  web_clip_id: number;
  query: string;
  quote?: string;
  include_library?: boolean;
  include_history?: boolean;
}

export interface AskWebClipStreamDone {
  conversation_id: number | null;
  web_clip_id: number | null;
  related_documents: WebClipRelatedDocument[];
  sources?: Source[];
  is_new_clip: boolean;
  ai_response: string;
}

export interface AskWebClipStreamCallbacks {
  onRelated?: (related: WebClipRelatedDocument[], sources?: Source[]) => void;
  onDelta?: (text: string) => void;
  onDone?: (payload: AskWebClipStreamDone) => void;
  onError?: (message: string) => void;
}

/**
 * Ask PaperPal a question about a saved article over SSE
 * (`POST /library/ai-conversations/chat_with_content/` with `web_clip_id` and `stream: true`).
 */
export async function askWebClipStream(
  params: AskWebClipStreamParams,
  callbacks: AskWebClipStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const csrf = await ensureCsrfToken();
  const res = await fetch(`${API_BASE}/library/ai-conversations/chat_with_content/`, {
    method: "POST",
    credentials: "include",
    headers: {
      ...(csrf ? { "X-CSRFToken": csrf } : {}),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ ...params, stream: true }),
    signal,
  });

  if (res.status === 401) {
    redirectToLogin();
    throw new Error("Your session has expired. Please sign in again.");
  }

  if (!res.ok) {
    let message = "PaperPal couldn't answer just now.";
    try {
      const data = (await res.json()) as { error?: string; detail?: string };
      message = data.error || data.detail || message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !res.body) {
    const data = (await res.json()) as AskWebClipStreamDone;
    const sources = Array.isArray(data.sources) ? data.sources : undefined;
    if (data.related_documents?.length || sources?.length) {
      callbacks.onRelated?.(data.related_documents ?? [], sources);
    }
    callbacks.onDone?.(data);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  let streamError: string | null = null;

  const handleEvents = (rawEvents: ReturnType<typeof parseSseBuffer>["events"]) => {
    for (const raw of rawEvents) {
      try {
        const payload = JSON.parse(raw.data) as Record<string, unknown>;
        if (!payload || typeof payload !== "object") continue;
        if (raw.event === "related" && (Array.isArray(payload.related_documents) || Array.isArray(payload.sources))) {
          callbacks.onRelated?.(
            Array.isArray(payload.related_documents) ? (payload.related_documents as WebClipRelatedDocument[]) : [],
            Array.isArray(payload.sources) ? (payload.sources as Source[]) : undefined,
          );
        } else if (raw.event === "delta" && typeof payload.text === "string") {
          callbacks.onDelta?.(payload.text);
        } else if (raw.event === "done") {
          finished = true;
          callbacks.onDone?.({
            conversation_id: (payload.conversation_id as number | null) ?? null,
            web_clip_id: (payload.web_clip_id as number | null) ?? null,
            related_documents: Array.isArray(payload.related_documents)
              ? (payload.related_documents as WebClipRelatedDocument[])
              : [],
            sources: Array.isArray(payload.sources) ? (payload.sources as Source[]) : undefined,
            is_new_clip: Boolean(payload.is_new_clip),
            ai_response: typeof payload.ai_response === "string" ? payload.ai_response : "",
          });
        } else if (raw.event === "error" && typeof payload.error === "string") {
          streamError = payload.error;
          callbacks.onError?.(payload.error);
        }
      } catch {
        /* ignore malformed event */
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(buffer);
      buffer = parsed.remainder;
      handleEvents(parsed.events);
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseSseBuffer(`${buffer}\n\n`);
      handleEvents(parsed.events);
    }
  } finally {
    reader.releaseLock();
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finished && !signal?.aborted) {
    throw new Error("The answer was cut off before finishing. Please try again.");
  }
}

/* ---------------- Voice Query (ASR) ---------------- */

export type VoiceQueryResponse = {
  transcript: string;
  context_terms: string[];
  duration: number | null;
  language: string | null;
};

/**
 * Send audio to backend for transcription with document context.
 * Uses cached technical terms from current page ± 2 for improved accuracy.
 */
export async function voiceQuery(
  audio: Blob,
  documentId: number,
  currentPage: number,
  filename = 'recording.webm',
): Promise<VoiceQueryResponse> {
  const form = new FormData();
  form.append('audio', audio, filename);
  form.append('document_id', String(documentId));
  form.append('current_page', String(currentPage));

  const r = await api.post<VoiceQueryResponse>('/library/voice-query/', form);
  return r.data;
}

/* ---------------- Streaming AI Q&A (SSE) ---------------- */

export interface AskAIStreamParams {
  document_id: number;
  query: string;
  quote?: string;
  quote_page?: number;
  page_number?: number;
  include_history?: boolean;
  include_library?: boolean;
}

export interface AskAIStreamCallbacks {
  onSources?: (sources: Source[], relatedDocuments?: WebClipRelatedDocument[]) => void;
  onDelta?: (text: string) => void;
  onDone?: (conversation: AIConversationData) => void;
  onError?: (message: string) => void;
}

/** Bulk-delete the current user's own AI conversation turns for one document or saved article. */
export async function clearAIConversation(
  target: { document_id: number } | { web_clip_id: number },
): Promise<{ deleted: number }> {
  const r = await api.post<{ deleted: number }>("/library/ai-conversations/clear/", target);
  return r.data;
}

/**
 * Ask PaperPal a question over SSE (`POST /library/ai-conversations/ask_ai/` with `stream: true`).
 * Uses httpOnly session cookies + `X-CSRFToken`, redirects to `/login` on 401, and degrades cleanly
 * if the server (or a test stub) replies with a single JSON `AIConversationData` body instead of SSE.
 */
export async function askAIStream(
  params: AskAIStreamParams,
  callbacks: AskAIStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const csrf = await ensureCsrfToken();
  const res = await fetch(`${API_BASE}/library/ai-conversations/ask_ai/`, {
    method: "POST",
    credentials: "include",
    headers: {
      ...(csrf ? { "X-CSRFToken": csrf } : {}),
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ ...params, stream: true }),
    signal,
  });

  if (res.status === 401) {
    redirectToLogin();
    throw new Error("Your session has expired. Please sign in again.");
  }

  if (!res.ok) {
    let message = "PaperPal couldn't answer just now.";
    try {
      const data = (await res.json()) as { error?: string; detail?: string };
      message = data.error || data.detail || message;
    } catch {
      /* non-JSON error body */
    }
    throw new Error(message);
  }

  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("text/event-stream") || !res.body) {
    const data = (await res.json()) as AIConversationData;
    if (data.sources?.length || data.related_documents?.length) {
      callbacks.onSources?.(data.sources ?? [], data.related_documents);
    }
    callbacks.onDone?.(data);
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finished = false;
  let streamError: string | null = null;

  const handleEvents = (rawEvents: ReturnType<typeof parseSseBuffer>["events"]) => {
    for (const raw of rawEvents) {
      const ev = decodeAskAIEvent(raw);
      if (!ev) continue;
      if (ev.type === "sources") {
        callbacks.onSources?.(ev.sources, ev.related_documents);
      } else if (ev.type === "delta") {
        callbacks.onDelta?.(ev.text);
      } else if (ev.type === "done") {
        finished = true;
        callbacks.onDone?.(ev.conversation);
      } else if (ev.type === "error") {
        streamError = ev.error;
        callbacks.onError?.(ev.error);
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(buffer);
      buffer = parsed.remainder;
      handleEvents(parsed.events);
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseSseBuffer(`${buffer}\n\n`);
      handleEvents(parsed.events);
    }
  } finally {
    reader.releaseLock();
  }

  if (streamError) {
    throw new Error(streamError);
  }
  if (!finished && !signal?.aborted) {
    throw new Error("The answer was cut off before finishing. Please try again.");
  }
}
