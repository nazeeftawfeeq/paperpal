import type { WebClipRelatedDocument } from "../../../../lib/api";
import type { Source } from "./citations";

/** One AI Q&A pair (`/library/ai-conversations/`). */
export interface AIConversationData {
  id: number;
  user: { id: number; username: string; first_name: string; last_name: string };
  document: number;
  user_question: string;
  ai_response: string;
  page_reference: number | null;
  /** The passage the question quoted ("Ask" on selected text), or "". */
  cited_text: string;
  /** The excerpts the answer cites as [n]; empty on answers from before inline citations. */
  sources?: Source[];
  /** Related library papers surfaced when cross-checking with My Library. */
  related_documents?: WebClipRelatedDocument[];
  ai_model: string;
  token_count: number | null;
  created_at: string;
}
