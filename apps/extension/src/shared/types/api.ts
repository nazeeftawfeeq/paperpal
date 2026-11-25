// API types - adapted from web app

export interface User {
  id: number;
  username: string;
  email: string;
  first_name?: string;
  last_name?: string;
}

export interface Document {
  id: number;
  title: string;
  author?: string;
  url?: string;
  created_at: string;
  updated_at: string;
  processing_status: 'pending' | 'processing' | 'completed' | 'failed';
  owner: User;
}

export interface SearchResult {
  document: Document;
  similarity_score: number;
  matching_chunks: Array<{
    text: string;
    page_number: number;
  }>;
  best_page: number;
}

export interface AIConversation {
  id: number;
  user_question: string;
  ai_response: string;
  page_reference?: number;
  cited_text: string;
  related_documents: RelatedDocument[];
  ai_model: string;
  token_count: number;
  created_at: string;
}

export interface RelatedDocument {
  id: number;
  title: string;
  extracted_title?: string;
  similarity_score: number;
  excerpt: string;
}

export interface ChatWithContentResponse {
  ai_response: string;
  web_clip_id: number;
  conversation_id: number;
  related_documents: RelatedDocument[];
  is_new_clip: boolean;
}

export interface CitationResponse {
  citation: string;
  style: string;
}

export interface ClipResponse {
  id: number;
  title: string;
  processing_status: string;
}

export interface WebClip {
  id: number;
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
  /** Summary + embeddings run in a background worker after the clip is saved. */
  processing_status: 'pending' | 'summarizing' | 'embeddings' | 'completed' | 'failed';
}

export const isWebClipProcessing = (clip: WebClip) =>
  clip.processing_status !== 'completed' && clip.processing_status !== 'failed';
