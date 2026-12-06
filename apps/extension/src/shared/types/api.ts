// API types matching apps/backend/library & apps/backend/accounts contracts.

export type ShareRole = 'owner' | 'commenter' | 'viewer';

export type CitationStyle = 'apa' | 'mla' | 'chicago' | 'ieee' | 'harvard' | 'bibtex';

export type InPagePillMode = 'papers_and_articles' | 'academic_only' | 'off';

export type WebClipProcessingStatus =
  | 'pending'
  | 'summarizing'
  | 'embeddings'
  | 'completed'
  | 'failed';

export interface User {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
}

export interface IndexFolder {
  id: number;
  name: string;
  parent: number | null;
  my_role: ShareRole;
  is_shared: boolean;
  owner_name: string | null;
  created_at: string | null;
}

export interface IndexDocument {
  id: number;
  title: string;
  extracted_title: string;
  author: string;
  publication_year: number | null;
  journal: string;
  doi: string;
  url: string;
  folder: number | null;
  created_at: string | null;
  updated_at: string | null;
  my_role: ShareRole;
  is_shared: boolean;
  owner_name: string | null;
  processing_status: string;
  ai_skipped: boolean;
  processing_error: string;
  page_count: number | null;
  size_bytes: number;
  last_read_at: string | null;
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
  folder: number | null;
  created_at: string | null;
  my_role: ShareRole;
  is_shared: boolean;
  owner_name: string | null;
  processing_status: WebClipProcessingStatus;
  has_embeddings: boolean;
}

export interface LibraryIndex {
  generated_at: string | null;
  folders: IndexFolder[];
  documents: IndexDocument[];
  web_clips: IndexWebClip[];
}

export interface QuotaEntry {
  used: number;
  limit: number | null;
  remaining: number | null;
  period: 'day' | 'total';
  unit?: 'bytes';
}

export interface UsageSummary {
  date: string;
  resets_at: string;
  exempt: boolean;
  shared_pool: boolean;
  ai: {
    enabled: boolean;
    reason: string | null;
    message: string | null;
  };
  uploads: {
    enabled: boolean;
    reason: string | null;
    message: string | null;
  };
  quotas: {
    ai_questions: QuotaEntry;
    voice: QuotaEntry;
    clips: QuotaEntry;
    documents: QuotaEntry;
    storage: QuotaEntry;
    ocr_pages: QuotaEntry;
  };
  limits: {
    max_upload_mb: number;
    max_bulk_files: number;
    max_bulk_mb: number;
    max_pages_per_doc: number;
    max_query_chars: number;
    max_voice_seconds: number;
    max_voice_mb: number;
  };
  budget?: {
    spent_usd: number;
    limit_usd: number;
  };
}

export interface RelatedDocument {
  id: number;
  title: string;
  extracted_title?: string;
  type?: 'document';
  similarity_score: number;
  best_page?: number;
  excerpt: string;
}

export interface AIConversationSource {
  index: number;
  page: number | null;
  text: string;
}

export interface AIConversation {
  id: number;
  user_question: string;
  ai_response: string;
  page_reference?: number | null;
  cited_text: string;
  sources?: AIConversationSource[];
  related_documents: RelatedDocument[];
  ai_model: string;
  token_count: number;
  created_at: string;
}

export interface AskDocumentPayload {
  document_id: number;
  query: string;
  quote?: string;
  quote_page?: number;
  page_number?: number;
  include_history?: boolean;
  history_limit?: number;
  include_library?: boolean;
  stream?: boolean;
}

export type AskDocumentSseEvent =
  | {
      type: 'sources';
      sources: AIConversationSource[];
      related_documents: RelatedDocument[];
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'done';
      conversation: AIConversation;
    }
  | {
      type: 'error';
      error: string;
      code?: string;
    };

export type ClearConversationTarget = { document_id: number } | { web_clip_id: number };

export interface ClearConversationResponse {
  deleted: number;
}

export interface ChatHistoryTurn {
  user_question: string;
  ai_response: string;
}

export interface ChatWithContentPayload {
  web_clip_id?: number;
  url?: string;
  title?: string;
  content?: string;
  metadata?: Record<string, unknown>;
  content_markdown?: string;
  site_name?: string;
  published_date?: string;
  excerpt?: string;
  folder?: number | null;
  query: string;
  quote?: string;
  include_library?: boolean;
  save_clip?: boolean;
  stream?: boolean;
  include_history?: boolean;
  history_limit?: number;
  history?: ChatHistoryTurn[];
}

export interface ChatWithContentResponse {
  ai_response: string;
  web_clip_id: number | null;
  conversation_id: number | null;
  sources?: AIConversationSource[];
  related_documents: RelatedDocument[];
  is_new_clip: boolean;
}

export type ChatSseEvent =
  | {
      type: 'related';
      related_documents: RelatedDocument[];
      sources?: AIConversationSource[];
      web_clip_id: number | null;
      is_new_clip: boolean;
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'done';
      conversation_id: number | null;
      web_clip_id: number | null;
      related_documents: RelatedDocument[];
      sources?: AIConversationSource[];
      is_new_clip: boolean;
      ai_response: string;
    }
  | {
      type: 'error';
      error: string;
      code?: string;
    };

export interface ClipFromWebPayload {
  url: string;
  title: string;
  content: string;
  metadata?: {
    author?: string;
    description?: string;
    domain?: string;
    site_name?: string;
    published_date?: string;
  };
  folder?: number | null;
  content_markdown?: string;
  site_name?: string;
  published_date?: string;
  excerpt?: string;
}

export interface ClipFromWebResponse {
  id: number;
  title: string;
  processing_status: WebClipProcessingStatus;
  is_duplicate?: boolean;
  folder?: number | null;
  folder_name?: string | null;
}

export interface WebClip {
  id: number;
  url: string;
  title: string;
  author: string;
  domain: string;
  site_name?: string;
  published_date?: string;
  excerpt?: string;
  reading_time_minutes?: number;
  folder?: number | null;
  folder_path?: string | null;
  extracted_text: string;
  content_markdown?: string;
  summary: string;
  created_at: string;
  last_accessed: string;
  access_count: number;
  has_embeddings: boolean;
  processing_status: WebClipProcessingStatus;
  my_role?: ShareRole;
  is_shared?: boolean;
  owner_display_name?: string;
}

export interface SemanticSearchDocumentResult {
  id: number;
  title: string;
  extracted_title?: string;
  author?: string;
  created_at: string;
  similarity_score: number;
  matching_chunks?: Array<{ text: string; page_number?: number }>;
  best_page?: number;
}

export interface SemanticSearchWebClipResult {
  web_clip: {
    id: number;
    title: string;
    url: string;
    author?: string;
    domain?: string;
    site_name?: string;
    created_at: string;
  };
  similarity_score: number;
  matching_chunks?: Array<{ text: string }>;
}

export interface SemanticSearchResponse {
  count: number;
  documents: SemanticSearchDocumentResult[];
  web_clips: SemanticSearchWebClipResult[];
}

export interface CitationPayload {
  url: string;
  title: string;
  author?: string;
  publication_date?: string;
  access_date: string;
  style: CitationStyle;
  journal?: string;
  doi?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  site_name?: string;
}

export interface CitationResponse {
  citation: string;
  style: CitationStyle;
  citations?: Record<CitationStyle, string>;
}

export interface DocumentProcessingStatusItem {
  id: number;
  processing_status: string;
  processing_error: string;
  ai_skipped: boolean;
  title?: string;
  extracted_title?: string;
  page_count?: number | null;
}

export interface UploadedDocumentResponse {
  id: number;
  title: string;
  extracted_title?: string;
  processing_status: string;
  folder?: number | null;
  folder_name?: string | null;
  oa_source?: string;
}

export interface OpenAccessLookupResponse {
  found: boolean;
  doi: string;
  pdf_url?: string;
  landing_url?: string;
  source?: string;
  version?: string;
  license?: string;
  reason?: string;
}

export interface FolderRecord {
  id: number;
  name: string;
  parent: number | null;
  path?: string;
  created_at?: string;
}

export interface OwnedFolderSummary {
  id: number;
  name: string;
  parent: number | null;
  depth: number;
  label: string;
  pathLabel: string;
}

export const isWebClipProcessing = (clip: Pick<WebClip, 'processing_status'>): boolean =>
  clip.processing_status !== 'completed' && clip.processing_status !== 'failed';
