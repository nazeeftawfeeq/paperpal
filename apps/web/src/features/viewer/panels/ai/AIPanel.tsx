/**
 * The AI tab: private RAG Q&A about this document (`ask_ai`). Answers are Markdown with inline
 * numbered citations that show the passage they come from (AIMessage). An empty conversation
 * offers a few questions to start with (each one a real AI call, only on click). A passage handed
 * over with "Ask" on selected text sits as a removable quote above the input and is sent as the
 * question's quoted context. Voice questions go through VoiceButton. History is cached in
 * localStorage per document and refreshed from the server when the tab opens.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2, MoreHorizontal, Sparkles, Trash2 } from "lucide-react";
import { useStageState } from "@embedpdf/react/stage";

import { Button } from "../../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../../components/ui/dropdown-menu";
import { api } from "../../../../lib/api";
import { useViewer } from "../../store";
import { Composer, ConfirmDialog, PanelActions } from "../shared";
import { AIMessage, PaperPalMark } from "./AIMessage";
import { MAX_QUOTE_CHARS } from "./citations";
import { VoiceButton } from "./VoiceButton";
import type { AIConversationData } from "./types";

const PENDING_ID = -1;
/** What a quote with no question of its own asks. */
const DEFAULT_QUOTE_QUESTION = "Explain this passage.";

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

function errorText(e: unknown, fallback: string) {
  const err = e as { response?: { data?: { error?: string; detail?: string } } };
  return err.response?.data?.error || err.response?.data?.detail || fallback;
}

/** Questions to start with: each is asked only when clicked. */
function useSuggestions(): string[] {
  const { doc } = useViewer();
  return useMemo(() => {
    const list = ["Summarise this paper", "What method does it use?", "What are the key findings?"];
    const term = doc.key_terms?.find((t) => t.length <= 60);
    if (term) list.push(`What does “${term}” mean in this paper?`);
    return list.slice(0, 4);
  }, [doc.key_terms]);
}

function EmptyConversation({ onAsk, disabled }: { onAsk: (question: string) => void; disabled: boolean }) {
  const { doc } = useViewer();
  const suggestions = useSuggestions();
  const ready = !doc.processing_status || doc.processing_status === "completed";
  return (
    <div className="tw:flex tw:h-full tw:flex-col tw:justify-end tw:gap-4 tw:pb-2">
      <div className="tw:space-y-1.5 tw:px-1">
        <div className="tw:flex tw:items-center tw:gap-2">
          <PaperPalMark />
          <h3 className="tw:text-sm tw:font-semibold">Ask PaperPal about this paper</h3>
        </div>
        <p className="tw:text-xs tw:leading-relaxed tw:text-muted-foreground">
          Answers come from the paper itself, with numbered links to the passages they use. Select text and choose <b>Ask</b> to ask about a passage.
        </p>
      </div>
      {ready ? (
        <ul aria-label="Suggested questions" className="tw:flex tw:flex-col tw:gap-1.5">
          {suggestions.map((q) => (
            <li key={q}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAsk(q)}
                className="tw:flex tw:w-full tw:items-center tw:gap-2 tw:rounded-xl tw:border tw:border-border tw:bg-card tw:px-3 tw:py-2 tw:text-left tw:text-sm tw:transition-colors tw:hover:border-primary/40 tw:hover:bg-accent tw:disabled:opacity-50"
              >
                <Sparkles className="tw:size-3.5 tw:shrink-0 tw:text-primary" aria-hidden />
                {q}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="tw:rounded-xl tw:bg-muted tw:px-3 tw:py-2 tw:text-xs tw:text-muted-foreground">
          PaperPal can answer once this paper has finished processing.
        </p>
      )}
    </div>
  );
}

export function AIPanel() {
  const { doc, me, askRequest, clearAsk } = useViewer();
  const currentPage = useStageState((s) => s.currentPageIndex) + 1;
  const [conversations, setConversations] = useState<AIConversationData[]>(() => readCache(doc.id).sort(byDate));
  const [query, setQuery] = useState("");
  const [quote, setQuote] = useState<string | null>(null);
  const [focusKey, setFocusKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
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

  // A passage handed over from a text selection ("Ask").
  useEffect(() => {
    if (askRequest) {
      setQuote(askRequest.quote.slice(0, MAX_QUOTE_CHARS));
      setFocusKey((k) => k + 1);
      clearAsk();
    }
  }, [askRequest, clearAsk]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api.get<AIConversationData[]>("/library/ai-conversations/", { params: { document: doc.id } });
      setConversations((prev) => [...r.data.sort(byDate), ...prev.filter((c) => c.id === PENDING_ID)]);
      setError(null);
    } catch (e) {
      setError(errorText(e, "Couldn't load your conversation."));
    } finally {
      setLoading(false);
    }
  }, [doc.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = async (typed: string, quoted: string | null) => {
    const question = typed.trim() || (quoted ? DEFAULT_QUOTE_QUESTION : "");
    if (!question || asking) return;
    setAsking(true);
    setError(null);
    setQuery("");
    setQuote(null);
    setConversations((prev) => [
      ...prev,
      {
        id: PENDING_ID,
        user: { id: me.id, username: me.username, first_name: me.first_name ?? "", last_name: me.last_name ?? "" },
        document: doc.id,
        user_question: question,
        ai_response: "",
        page_reference: null,
        cited_text: quoted ?? "",
        sources: [],
        ai_model: "",
        token_count: null,
        created_at: new Date().toISOString(),
      },
    ]);
    try {
      const r = await api.post<AIConversationData>("/library/ai-conversations/ask_ai/", {
        document_id: doc.id,
        query: question,
        ...(quoted ? { quote: quoted } : {}),
        include_history: true,
      });
      setConversations((prev) => [...prev.filter((c) => c.id !== PENDING_ID), r.data]);
    } catch (e) {
      setConversations((prev) => prev.filter((c) => c.id !== PENDING_ID));
      setQuery(typed);
      setQuote(quoted);
      setError(errorText(e, "PaperPal couldn't answer just now."));
    } finally {
      setAsking(false);
    }
  };

  const clear = async () => {
    setLoading(true);
    try {
      await Promise.all(conversations.filter((c) => c.id > 0).map((c) => api.delete(`/library/ai-conversations/${c.id}/`)));
      setConversations([]);
      localStorage.removeItem(cacheKey(doc.id));
    } catch {
      setError("Couldn't clear the conversation.");
      void load();
    } finally {
      setLoading(false);
    }
  };

  const latestId = conversations[conversations.length - 1]?.id;
  const empty = conversations.length === 0;

  return (
    <div className="tw:flex tw:h-full tw:min-h-0 tw:flex-col">
      <PanelActions>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Conversation options">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem variant="destructive" disabled={empty || loading || asking} onSelect={() => setConfirmClear(true)}>
              <Trash2 /> Clear conversation
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </PanelActions>

      <div className="tw:min-h-0 tw:flex-1 tw:space-y-6 tw:overflow-y-auto tw:px-4 tw:pt-4 tw:pb-2" aria-live="polite">
        {loading && empty && (
          <div className="tw:flex tw:justify-center tw:py-10 tw:text-muted-foreground">
            <Loader2 className="tw:size-6 tw:animate-spin" />
          </div>
        )}
        {!loading && empty && <EmptyConversation onAsk={(q) => void ask(q, null)} disabled={asking} />}
        {conversations.map((c) => (
          <AIMessage
            key={c.id}
            conversation={c}
            pending={c.id === PENDING_ID}
            latest={c.id === latestId}
            retryDisabled={asking}
            onRetry={() => void ask(c.user_question, c.cited_text || null)}
          />
        ))}
        {error && (
          <div role="alert" className="tw:flex tw:items-start tw:gap-2 tw:rounded-lg tw:border tw:border-destructive/30 tw:bg-destructive/10 tw:p-3 tw:text-sm tw:text-destructive">
            <AlertCircle className="tw:mt-0.5 tw:size-4 tw:shrink-0" />
            {error}
          </div>
        )}
        <div ref={endRef} />
      </div>

      <Composer
        value={query}
        onChange={setQuery}
        onSend={() => void ask(query, quote)}
        busy={asking}
        placeholder={quote ? "Ask about this passage…" : "Ask about this paper…"}
        autoFocusKey={focusKey}
        quote={quote}
        onRemoveQuote={() => setQuote(null)}
        hint="Answers come from this paper. Only you see them."
        extra={
          <VoiceButton
            documentId={doc.id}
            currentPage={currentPage}
            disabled={asking}
            onTranscript={(text) => setQuery((prev) => (prev ? `${prev} ${text}` : text))}
          />
        }
      />

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear this conversation?"
        description="Your questions and PaperPal's answers about this paper will be deleted. This can't be undone."
        confirmLabel="Clear conversation"
        onConfirm={() => void clear()}
      />
    </div>
  );
}
