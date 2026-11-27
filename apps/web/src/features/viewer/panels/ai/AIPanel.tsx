/**
 * The AI tab: private RAG Q&A about this document (`ask_ai`), with page citations that
 * jump to the page. Voice questions go through VoiceButton. History is cached in
 * localStorage per document and refreshed from the server when the tab opens.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { AlertCircle, BotMessageSquare, Loader2, Trash2 } from "lucide-react";
import { useStageState } from "@embedpdf/react/stage";

import { Button } from "../../../../components/ui/button";
import { Tip } from "../../../../components/ui/tooltip";
import { api } from "../../../../lib/api";
import { useViewer } from "../../store";
import { Composer, EmptyState, PageChips, pageReferences } from "../shared";
import { VoiceButton } from "./VoiceButton";
import type { AIConversationData } from "./types";

const PENDING_ID = -1;

function cacheKey(documentId: number) {
  return `ai_conversations_${documentId}`;
}

function readCache(documentId: number): AIConversationData[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(cacheKey(documentId)) || "[]") as AIConversationData[];
    return parsed.filter((c) => c.id !== PENDING_ID);
  } catch {
    return [];
  }
}

const byDate = (a: AIConversationData, b: AIConversationData) =>
  new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

export function AIPanel() {
  const { doc, me, askQuery, clearAsk } = useViewer();
  const currentPage = useStageState((s) => s.currentPageIndex) + 1;
  const [conversations, setConversations] = useState<AIConversationData[]>(() => readCache(doc.id).sort(byDate));
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(cacheKey(doc.id), JSON.stringify(conversations.filter((c) => c.id !== PENDING_ID)));
    } catch {
      /* storage full: the server still has the history */
    }
  }, [conversations, doc.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [conversations]);

  // A question handed over from a text selection ("Ask").
  useEffect(() => {
    if (askQuery) {
      setQuery(askQuery);
      clearAsk();
    }
  }, [askQuery, clearAsk]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get<AIConversationData[]>("/library/ai-conversations/", { params: { document: doc.id } });
      setConversations((prev) => [...r.data.sort(byDate), ...prev.filter((c) => c.id === PENDING_ID)]);
      setError(null);
    } catch (e) {
      const err = e as { response?: { data?: { detail?: string } } };
      setError(err.response?.data?.detail || "Couldn't load your conversation.");
    } finally {
      setLoading(false);
    }
  }, [doc.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = async () => {
    const question = query.trim();
    if (!question) return;
    setAsking(true);
    setError(null);
    setQuery("");
    setConversations((prev) => [
      ...prev,
      {
        id: PENDING_ID,
        user: { id: me.id, username: me.username, first_name: me.first_name ?? "", last_name: me.last_name ?? "" },
        document: doc.id,
        user_question: question,
        ai_response: "",
        page_reference: null,
        cited_text: "",
        ai_model: "",
        token_count: null,
        created_at: new Date().toISOString(),
      },
    ]);
    try {
      const r = await api.post<AIConversationData>("/library/ai-conversations/ask_ai/", {
        document_id: doc.id,
        query: question,
        include_history: true,
      });
      setConversations((prev) => [...prev.filter((c) => c.id !== PENDING_ID), r.data]);
    } catch (e) {
      setConversations((prev) => prev.filter((c) => c.id !== PENDING_ID));
      setQuery(question);
      const err = e as { response?: { data?: { error?: string; detail?: string } } };
      setError(err.response?.data?.error || err.response?.data?.detail || "PaperPal couldn't answer just now.");
    } finally {
      setAsking(false);
    }
  };

  const clear = async () => {
    if (!window.confirm("Clear your conversation about this document? This can't be undone.")) return;
    setLoading(true);
    try {
      await Promise.all(conversations.filter((c) => c.id > 0).map((c) => api.delete(`/library/ai-conversations/${c.id}/`)));
      setConversations([]);
      localStorage.removeItem(cacheKey(doc.id));
    } catch {
      setError("Couldn't clear the conversation.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="tw:flex tw:h-full tw:min-h-0 tw:flex-col">
      <div className="tw:flex tw:items-center tw:justify-between tw:px-4 tw:py-2 tw:text-xs tw:text-muted-foreground">
        <span>Answers come from this paper. Only you see this conversation.</span>
        {conversations.length > 0 && (
          <Tip label="Clear conversation">
            <Button variant="ghost" size="icon-sm" aria-label="Clear conversation" onClick={() => void clear()} disabled={loading || asking}>
              <Trash2 />
            </Button>
          </Tip>
        )}
      </div>

      <div className="tw:min-h-0 tw:flex-1 tw:space-y-5 tw:overflow-y-auto tw:px-4 tw:pb-4" aria-live="polite">
        {error && (
          <div className="tw:flex tw:items-start tw:gap-2 tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/10 tw:p-3 tw:text-sm tw:text-destructive">
            <AlertCircle className="tw:mt-0.5 tw:size-4 tw:shrink-0" />
            {error}
          </div>
        )}
        {loading && conversations.length === 0 && (
          <div className="tw:flex tw:justify-center tw:py-10 tw:text-muted-foreground">
            <Loader2 className="tw:size-6 tw:animate-spin" />
          </div>
        )}
        {!loading && conversations.length === 0 && (
          <EmptyState icon={<BotMessageSquare />} title="Ask PaperPal about this paper">
            Select text and choose <b>Ask</b>, or type a question below.
          </EmptyState>
        )}
        {conversations.map((c) => (
          <div key={c.id} className="tw:space-y-2">
            <div className="tw:ml-auto tw:w-fit tw:max-w-[85%] tw:rounded-2xl tw:rounded-br-md tw:bg-primary tw:px-3.5 tw:py-2 tw:text-sm tw:whitespace-pre-wrap tw:text-primary-foreground">
              {c.user_question}
            </div>
            <div className="tw:max-w-[92%]">
              <div className="tw:mb-1 tw:flex tw:items-center tw:gap-1.5 tw:text-xs tw:text-muted-foreground">
                <BotMessageSquare className="tw:size-3.5" />
                PaperPal
                {c.id !== PENDING_ID && <> · {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })}</>}
              </div>
              <div className="tw:rounded-2xl tw:rounded-tl-md tw:border tw:border-border tw:bg-card tw:px-3.5 tw:py-2.5 tw:text-sm tw:leading-relaxed tw:whitespace-pre-wrap tw:text-card-foreground">
                {c.id === PENDING_ID ? (
                  <span className="tw:inline-flex tw:items-center tw:gap-2 tw:text-muted-foreground">
                    <Loader2 className="tw:size-4 tw:animate-spin" /> Reading the paper…
                  </span>
                ) : (
                  c.ai_response
                )}
                <PageChips pages={pageReferences(c.ai_response, c.page_reference)} />
              </div>
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <Composer
        value={query}
        onChange={setQuery}
        onSend={() => void ask()}
        busy={asking}
        placeholder="Ask about this paper…"
        autoFocusKey={askQuery}
        extra={
          <VoiceButton
            documentId={doc.id}
            currentPage={currentPage}
            disabled={asking}
            onTranscript={(text) => setQuery((prev) => (prev ? `${prev} ${text}` : text))}
          />
        }
      />
    </div>
  );
}
