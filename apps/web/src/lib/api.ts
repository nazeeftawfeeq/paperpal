import axios, { AxiosError, AxiosHeaders, type InternalAxiosRequestConfig } from "axios";
import { decodeAskAIEvent, parseSseBuffer } from "../features/viewer/panels/ai/stream";
import type { Source } from "../features/viewer/panels/ai/citations";
import type { AIConversationData } from "../features/viewer/panels/ai/types";

const API_BASE =
  import.meta.env.VITE_API_BASE ?? "http://127.0.0.1:8000/api/v1";

export const api = axios.create({ baseURL: API_BASE });

/* ---------------- Token helpers ---------------- */

type Jwt = { exp?: number };

const decode = (token: string): Jwt | null => {
  try {
    const [, payload] = token.split(".");
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(json);
  } catch {
    return null;
  }
};

const now = () => Math.floor(Date.now() / 1000);

const isExpiringSoon = (token?: string | null, skewSec = 60) => {
  if (!token) return true;
  const d = decode(token);
  if (!d?.exp) return true;
  return d.exp - now() <= skewSec;
};

const getAccess = () => localStorage.getItem("access");
const getRefresh = () => localStorage.getItem("refresh");

const setTokens = (access: string, refresh?: string) => {
  localStorage.setItem("access", access);
  if (refresh) localStorage.setItem("refresh", refresh);
};

const hardLogout = () => {
  localStorage.removeItem("access");
  localStorage.removeItem("refresh");
  // Hard redirect so in-memory state is cleared too
  // Only redirect if not already on login page to prevent reload loops
  if (!window.location.pathname.includes("/login") &&
    !window.location.pathname.includes("/register")) {
    window.location.replace("/login");
  }
};

/* -------- single-flight refresh to avoid stampedes -------- */

let refreshPromise: Promise<string> | null = null;

const refreshAccessToken = async (): Promise<string> => {
  if (refreshPromise) return refreshPromise;

  const refresh = getRefresh();
  if (!refresh) {
    hardLogout();
    throw new Error("No refresh token");
  }

  refreshPromise = (async () => {
    try {
      const r = await axios.post<{ access: string }>(
        `${API_BASE}/accounts/token/refresh/`,
        { refresh }
      );
      const newAccess = r.data.access;
      if (!newAccess) throw new Error("No access in refresh response");
      setTokens(newAccess);
      return newAccess;
    } catch (e) {
      hardLogout(); // invalid refresh → force login
      throw e;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
};

const ensureFreshAccess = async (): Promise<string | null> => {
  const access = getAccess();
  if (!access || isExpiringSoon(access)) {
    return await refreshAccessToken();
  }
  return access;
};

/* ---------------- Axios interceptors ---------------- */

// Attach (fresh) access token to every request except auth endpoints
api.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const url = config.url ?? "";
    const isAuth =
      url.includes("/accounts/token/") ||
      url.includes("/accounts/register/");

    if (!isAuth) {
      try {
        const token = await ensureFreshAccess();
        if (token) {
          config.headers = AxiosHeaders.from(config.headers);
          config.headers.set("Authorization", `Bearer ${token}`);
        }
      } catch {
        // ensureFreshAccess already redirected on failure
        throw new axios.Cancel("Auth refresh failed");
      }
    }
    return config;
  }
);

// Retry once on 401 after refreshing
api.interceptors.response.use(
  (res) => res,
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & {
      _retry?: boolean;
    }) | undefined;

    if (!original || original._retry) {
      return Promise.reject(error);
    }

    if (error.response?.status === 401) {
      original._retry = true;
      try {
        const newAccess = await refreshAccessToken();
        original.headers = AxiosHeaders.from(original.headers);
        original.headers.set("Authorization", `Bearer ${newAccess}`);
        return api.request(original);
      } catch {
        // refreshAccessToken already forced logout
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  }
);

/* ---------------- Types ---------------- */

export type User = {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
  date_joined: string;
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
    shared_by_email: string;
    role: string;
    shared_at: string;
    message?: string;
  };
  // Processing fields:
  processing_status?: 'pending' | 'extracting' | 'ocr' | 'metadata' | 'summarizing' | 'embeddings' | 'completed' | 'failed';
  processing_progress?: number;
  processing_error?: string;
  processed_at?: string;
  summary?: string;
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
  url: string;
  title: string;
  author: string;
  domain: string;
  extracted_text: string;
  summary: string;
  created_at: string;
  last_accessed: string;
  access_count: number;
  has_embeddings: boolean;
};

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
  owner?: string;
  created_at: string;
  // NEW FIELDS:
  is_shared?: boolean;
  share_count?: number;
  my_role?: 'owner' | 'viewer' | 'commenter' | 'editor' | null;
  share_info?: {
    shared_by: string;
    shared_by_email: string;
    role: string;
    shared_at: string;
    message?: string;
  };
};


/* ---------------- Auth endpoints ---------------- */

// Use bare axios so interceptors don't try to refresh here
export async function login(username: string, password: string) {
  const r = await axios.post<{ access: string; refresh: string }>(
    `${API_BASE}/accounts/token/`,
    { username, password }
  );
  setTokens(r.data.access, r.data.refresh);
  return r.data;
}

export async function register(payload: {
  username: string;
  email?: string;
  password: string;
  first_name?: string;
  last_name?: string;
}) {
  await axios.post(`${API_BASE}/accounts/register/`, payload);
}

export async function me() {
  const r = await api.get<User>("/accounts/me/");
  return r.data;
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

export async function uploadDocumentToFolder(
  title: string,
  file: File,
  folderId: number | null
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
  });
  return r.data;
}

export async function getDocument(id: number) {
  const r = await api.get<Document>(`/library/documents/${id}/`);
  return r.data;
}

export async function getDocumentProcessingStatus(id: number, signal?: AbortSignal) {
  const r = await api.get<{
    status: string;
    progress: number;
    error: string;
    completed: boolean;
    processed_at: string | null;
  }>(`/library/documents/${id}/processing_status/`, { signal });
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
  limit?: number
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
    }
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
  rootFolderId: number | null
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
    skipped: Array<{ name: string; reason: string }>;
    count: number;
  }>(
    "/library/documents/bulk_upload/",
    form,
    { headers: { "Content-Type": "multipart/form-data" } }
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
 * request finish after the page is gone, which axios can't do. Best effort, no token refresh.
 */
export function saveReadingStateOnExit(documentId: number, state: ReadingState) {
  const access = getAccess();
  if (!access) return;
  void fetch(`${API_BASE}/library/documents/${documentId}/reading-state/`, {
    method: "PUT",
    keepalive: true,
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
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

/** Best-effort save on page hide/unload using keepalive fetch. */
export function saveDocumentNoteOnExit(documentId: number, content: Record<string, unknown>) {
  const access = getAccess();
  if (!access) return;
  void fetch(`${API_BASE}/library/documents/${documentId}/note/`, {
    method: "PUT",
    keepalive: true,
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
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

export async function listFolderShares(folderId: number): Promise<ShareRecord[]> {
  const r = await api.get<ShareRecord[]>(`/library/folder-shares/?folder=${folderId}`);
  return r.data;
}
export async function listDocumentShares(docId: number): Promise<ShareRecord[]> {
  const r = await api.get<ShareRecord[]>(`/library/document-shares/?document=${docId}`);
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

export async function removeMyShareAccess(kind: "folder" | "document", itemId: number) {
  // Use the dedicated backend endpoint to remove current user's own share
  const base = kind === "folder" ? "folder-shares" : "document-shares";
  const itemKey = kind === "folder" ? "folder" : "document";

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
};

export async function getCitation(docId: number, style: CitationStyle = 'apa'): Promise<CitationResponse> {
  const r = await api.get<CitationResponse>(`/library/documents/${docId}/citation/`, {
    params: { style }
  });
  return r.data;
}

/* ---------------- Web Clips ---------------- */

export async function listWebClips() {
  const r = await api.get<WebClip[]>('/library/web-clips/');
  return r.data;
}

export async function deleteWebClip(id: number) {
  await api.delete(`/library/web-clips/${id}/`);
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
}

export interface AskAIStreamCallbacks {
  onSources?: (sources: Source[]) => void;
  onDelta?: (text: string) => void;
  onDone?: (conversation: AIConversationData) => void;
  onError?: (message: string) => void;
}

/**
 * Ask PaperPal a question over SSE (`POST /library/ai-conversations/ask_ai/` with `stream: true`).
 * Uses the same single-flight JWT refresh and 401 retry as `api`, and degrades cleanly if the
 * server (or a test stub) replies with a single JSON `AIConversationData` body instead of SSE.
 */
export async function askAIStream(
  params: AskAIStreamParams,
  callbacks: AskAIStreamCallbacks,
  signal?: AbortSignal,
): Promise<void> {
  const send = async (token: string | null) =>
    fetch(`${API_BASE}/library/ai-conversations/ask_ai/`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ ...params, stream: true }),
      signal,
    });

  let token = await ensureFreshAccess();
  let res = await send(token);

  if (res.status === 401) {
    token = await refreshAccessToken();
    res = await send(token);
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
    if (data.sources?.length) callbacks.onSources?.(data.sources);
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
        callbacks.onSources?.(ev.sources);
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
