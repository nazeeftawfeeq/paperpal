/** One AI Q&A pair (`/library/ai-conversations/`). */
export interface AIConversationData {
  id: number;
  user: { id: number; username: string; first_name: string; last_name: string };
  document: number;
  user_question: string;
  ai_response: string;
  page_reference: number | null;
  cited_text: string;
  ai_model: string;
  token_count: number | null;
  created_at: string;
}
