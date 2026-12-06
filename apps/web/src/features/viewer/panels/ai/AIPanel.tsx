/**
 * The AI tab: private RAG Q&A about this document (`ask_ai`, streamed over SSE). Answers render
 * token-by-token as Markdown with inline numbered citations that show the passage they come from
 * (AIMessage) and can be saved directly to the private notebook. An empty conversation offers a
 * few questions to start with (each one a real AI call, only on click). Selection actions ("Ask",
 * "Explain", "Define", "Summarise this page") hand over a quoted passage or submit immediately.
 * Voice questions go through VoiceButton inside the composer. History is cached in localStorage
 * per document and refreshed from the server when the tab opens.
 *
 * Limits (GET /accounts/usage/): the composer says how many questions are left today, and while
 * AI is paused (kill switch or daily budget) or today's questions are used up, a notice replaces
 * asking. The usage is fetched again after every question and when the daily quotas reset.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CirclePause, Loader2, MoreHorizontal, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useStageState } from "@embedpdf/react/stage";

import { Button } from "../../../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../../../components/ui/dropdown-menu";
import { api, askAIStream, clearAIConversation, getUsage, type UsageSummary } from "../../../../lib/api";
import { domScrollBehavior } from "../../shell/a11y";
import { useViewer } from "../../store";
import { emitGuideEvent, useOptionalGuide } from "../../../guide/GuideContext";
import { Composer, ConfirmDialog, PanelActions, PanelErrorState } from "../shared";
import { AIMessage, PaperPalMark } from "./AIMessage";
import { buildSuggestedQuestions } from "./actions";
import { MAX_QUOTE_CHARS } from "./citations";
import { LibraryToggle } from "./LibraryToggle";
import { VoiceButton } from "./VoiceButton";
import type { AIConversationData } from "./types";
import { askBlockedReason, msUntilReset, questionsLeftText, voiceBlockedReason } from "./usage";

const PRIVACY_HINT = "Answers come from this paper. Only you see them.";
const PRIVACY_HINT_LIBRARY = "Answers come from this paper & your library. Only you see them.";
const INCLUDE_LIBRARY_STORAGE_KEY = "pp.viewer.includeLibrary";
/** Longest wait before the usage is fetched again for a reset (setTimeout's own limit is ~24.8 days). */
const MAX_RESET_WAIT_MS = 24 * 60 * 60 * 1000;

function readIncludeLibraryPreference(): boolean {
  try {
    return localStorage.getItem(INCLUDE_LIBRARY_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** The user's usage and limits, fetched now, on `refresh()`, and again when daily quotas reset. */
function useUsage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const refresh = useCallback(async () => {
    try {
      setUsage(await getUsage());
    } catch {
      /* keep the last known usage; the server still enforces every limit */
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const wait = msUntilReset(usage);
    if (wait === null) return;
    const timer = window.setTimeout(() => void refresh(), Math.min(wait + 5_000, MAX_RESET_WAIT_MS));
    return () => window.clearTimeout(timer);
  }, [usage, refresh]);
  return { usage, refresh };
}

const PENDING_ID = -1;
/** What a quote with no question of its own asks. */
const DEFAULT_QUOTE_QUESTION = "Explain this passage.";

type ConversationRow = AIConversationData & { stopped?: boolean };

function cacheKey(documentId: number) {
  return `ai_conversations_${documentId}`;
}

function readCache(documentId: number): ConversationRow[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(cacheKey(documentId)) || "[]") as ConversationRow[];
    return parsed.filter((c) => c.id > 0);
  } catch {
    return [];
  }
}

const byDate = (a: ConversationRow, b: ConversationRow) =>
  new Date(a.created_at).getTime() - new Date(b.created_at).getTime();

function errorText(e: unknown, fallback: string) {
  if (e instanceof Error && e.message) return e.message;
  const err = e as { response?: { data?: { error?: string; detail?: string } } };
  return err.response?.data?.error || err.response?.data?.detail || fallback;
}

/** Questions to start with: each is asked only when clicked. */
function useSuggestions(): string[] {
  const { doc } = useViewer();
  return useMemo(() => buildSuggestedQuestions(doc.suggested_questions), [doc.suggested_questions]);
}

function EmptyConversation({ onAsk, disabled }: { onAsk: (question: string) => void; disabled: boolean }) {
  const { doc } = useViewer();
  const suggestions = useSuggestions();
  const ready = !doc.processing_status || doc.processing_status === "completed";
  if (ready && doc.ai_skipped) {
    return (
      <div className="flex h-full flex-col justify-end gap-4 pb-2">
        <p className="rounded-xl bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground">
          PaperPal's AI was paused when this paper was processed, so it can't answer questions about it yet.
          {doc.my_role === "owner" ? " Retry processing from your library once AI is back." : ""}
        </p>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col justify-end gap-4 pb-2">
      <div className="space-y-1.5 px-1">
        <div className="flex items-center gap-2">
          <PaperPalMark />
          <h3 className="text-sm font-semibold">Ask PaperPal about this paper</h3>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Answers come from the paper itself, with numbered links to the passages they use. Select text and choose <b>Ask</b>, <b>Explain</b> or <b>Define</b> to ask about a passage.
        </p>
      </div>
      {ready ? (
        <ul aria-label="Suggested questions" className="flex flex-col gap-1.5">
          {suggestions.map((q) => (
            <li key={q}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAsk(q)}
                className="flex w-full items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-50"
              >
                <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
                {q}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
          PaperPal can answer once this paper has finished processing.
        </p>
      )}
    </div>
  );
}

export function AIPanel() {
  const { doc, me, askRequest, clearAsk } = useViewer();
  const guide = useOptionalGuide();
  const currentPage = useStageState((s) => s.currentPageIndex) + 1;
  const [conversations, setConversations] = useState<ConversationRow[]>(() => readCache(doc.id).sort(byDate));
  const [query, setQuery] = useState("");
  const [quote, setQuote] = useState<string | null>(null);
  const [quotePage, setQuotePage] = useState<number | null>(null);
  const [includeLibrary, setIncludeLibrary] = useState<boolean>(readIncludeLibraryPreference);
  const [focusKey, setFocusKey] = useState(0);
  const [loading, setLoading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const askingRef = useRef(false);
  askingRef.current = asking;
  const mountedRef = useRef(true);
  const consumedAskRef = useRef<typeof askRequest>(null);
  const sessionIdsRef = useRef<Set<number>>(new Set());
  const { usage, refresh: refreshUsage } = useUsage();
  const askBlocked = askBlockedReason(usage);
  const voiceBlocked = voiceBlockedReason(usage);
  const questionsLeft = questionsLeftText(usage);

  useEffect(() => {
    try {
      localStorage.setItem(cacheKey(doc.id), JSON.stringify(conversations.filter((c) => c.id > 0)));
    } catch {
      /* storage full: the server still has the history */
    }
  }, [conversations, doc.id]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: asking ? "auto" : domScrollBehavior(), block: "end" });
  }, [conversations, asking]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const r = await api.get<AIConversationData[]>("/library/ai-conversations/", { params: { document: doc.id } });
      const fetchedIds = new Set(r.data.map((c) => c.id));
      setConversations((prev) =>
        [
          ...r.data,
          ...prev.filter((c) => (c.id < 0 || sessionIdsRef.current.has(c.id)) && !fetchedIds.has(c.id)),
        ].sort(byDate),
      );
      setError(null);
      setLoadError(null);
    } catch (e) {
      const msg = errorText(e, "Couldn't load your conversation.");
      setLoadError(msg);
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [doc.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const ask = useCallback(
    async (typed: string, quoted: string | null, pageNumber: number | null = null, quotedPage: number | null = null) => {
      const question = typed.trim() || (quoted ? DEFAULT_QUOTE_QUESTION : "");
      if (!question || askingRef.current) return;

      const controller = new AbortController();
      abortRef.current = controller;
      askingRef.current = true;
      setAsking(true);
      setError(null);
      setQuery("");
      setQuote(null);
      setQuotePage(null);

      setConversations((prev) => [
        ...prev,
        {
          id: PENDING_ID,
          user: { id: me.id, username: me.username, first_name: me.first_name ?? "", last_name: me.last_name ?? "" },
          document: doc.id,
          user_question: question,
          ai_response: "",
          page_reference: pageNumber,
          cited_text: quoted ?? "",
          sources: [],
          related_documents: [],
          ai_model: "",
          token_count: null,
          created_at: new Date().toISOString(),
        },
      ]);

      let streamedText = "";
      try {
        await askAIStream(
          {
            document_id: doc.id,
            query: question,
            ...(quoted ? { quote: quoted } : {}),
            ...(quotedPage ? { quote_page: quotedPage } : {}),
            ...(pageNumber ? { page_number: pageNumber } : {}),
            include_history: true,
            include_library: includeLibrary,
          },
          {
            onSources(sources, relatedDocuments) {
              if (!mountedRef.current) return;
              setConversations((prev) =>
                prev.map((c) =>
                  c.id === PENDING_ID
                    ? {
                        ...c,
                        sources,
                        ...(relatedDocuments ? { related_documents: relatedDocuments } : {}),
                      }
                    : c,
                ),
              );
            },
            onDelta(delta) {
              streamedText += delta;
              if (!mountedRef.current) return;
              setConversations((prev) =>
                prev.map((c) => (c.id === PENDING_ID ? { ...c, ai_response: c.ai_response + delta } : c)),
              );
            },
            onDone(saved) {
              sessionIdsRef.current.add(saved.id);
              if (!mountedRef.current) return;
              setConversations((prev) => [...prev.filter((c) => c.id !== PENDING_ID), saved]);
            },
          },
          controller.signal,
        );
      } catch (e) {
        if (!mountedRef.current) return;
        if (controller.signal.aborted) {
          if (streamedText.trim()) {
            const stoppedId = -Date.now();
            setConversations((prev) =>
              prev.map((c) => (c.id === PENDING_ID ? { ...c, id: stoppedId, stopped: true } : c)),
            );
          } else {
            setConversations((prev) => prev.filter((c) => c.id !== PENDING_ID));
            setQuery(typed);
            setQuote(quoted);
            setQuotePage(quotedPage);
          }
        } else {
          setConversations((prev) => prev.filter((c) => c.id !== PENDING_ID));
          setQuery(typed);
          setQuote(quoted);
          setQuotePage(quotedPage);
          setError(errorText(e, "PaperPal couldn't answer just now."));
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        askingRef.current = false;
        if (mountedRef.current) {
          setAsking(false);
          // A question (even a stopped or refused one) changes what's left today.
          void refreshUsage();
        }
      }
    },
    [doc.id, includeLibrary, me.first_name, me.id, me.last_name, me.username, refreshUsage],
  );

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  // A selection action handed over from the page ("Ask", "Explain", "Define", "Summarise this page").
  useEffect(() => {
    if (!askRequest || consumedAskRef.current === askRequest) return;
    consumedAskRef.current = askRequest;
    if (askRequest.submit && askRequest.query) {
      if (askingRef.current) {
        toast.info("PaperPal is still answering — stop it or wait a moment.");
        clearAsk();
        return;
      }
      const { query: reqQuery, quote: reqQuote, pageNumber, quotePage: reqQuotePage } = askRequest;
      clearAsk();
      void ask(
        reqQuery,
        reqQuote ? reqQuote.slice(0, MAX_QUOTE_CHARS) : null,
        pageNumber ?? null,
        reqQuotePage ?? null,
      );
      return;
    }
    if (askRequest.quote) {
      setQuote(askRequest.quote.slice(0, MAX_QUOTE_CHARS));
      setQuotePage(askRequest.quotePage ?? null);
      setFocusKey((k) => k + 1);
    }
    clearAsk();
  }, [askRequest, clearAsk, ask]);

  const toggleIncludeLibrary = useCallback((next: boolean) => {
    setIncludeLibrary(next);
    try {
      localStorage.setItem(INCLUDE_LIBRARY_STORAGE_KEY, next ? "1" : "0");
    } catch {
      /* ignore storage errors */
    }
  }, []);

  const clear = async () => {
    setLoading(true);
    try {
      await clearAIConversation({ document_id: doc.id });
      sessionIdsRef.current.clear();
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

  const guideUpdateRuntime = guide?.updateRuntime;
  useEffect(() => {
    if (!guideUpdateRuntime) return;
    if (!empty) {
      guideUpdateRuntime({ viewerHasConversation: true });
    } else if (!loading) {
      guideUpdateRuntime({ viewerHasConversation: false });
    }
  }, [empty, guideUpdateRuntime, loading]);

  return (
    <div data-guide="panel-ai" className="flex h-full min-h-0 flex-col">
      <PanelActions>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="pp-sheet-btn" aria-label="Conversation options">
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

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 pt-4 pb-2" aria-live="polite">
        {loading && empty && (
          <div role="status" aria-label="Loading conversation" className="flex justify-center py-10 text-muted-foreground">
            <Loader2 className="size-6 animate-spin" aria-hidden />
          </div>
        )}
        {!loading && empty && loadError && (
          <PanelErrorState title="Couldn't load your conversation" description={loadError} onRetry={() => void load()} />
        )}
        {!loading && empty && !loadError && (
          <EmptyConversation onAsk={(q) => void ask(q, null)} disabled={asking || Boolean(askBlocked)} />
        )}
        {conversations.map((c) => {
          const isPending = c.id === PENDING_ID;
          return (
            <AIMessage
              key={c.id}
              conversation={c}
              pending={isPending && !c.ai_response}
              streaming={isPending && Boolean(c.ai_response)}
              stopped={c.stopped}
              latest={c.id === latestId}
              retryDisabled={asking}
              onRetry={() => void ask(c.user_question, c.cited_text || null, c.page_reference)}
            />
          );
        })}
        {error && !(empty && loadError) && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span className="flex-1">{error}</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {askBlocked && (
        <div
          role="status"
          data-testid="ai-paused"
          className="mx-3 mt-2 flex items-start gap-2 rounded-xl border border-border bg-muted px-3 py-2 text-xs leading-relaxed text-muted-foreground"
        >
          <CirclePause className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{askBlocked}</span>
        </div>
      )}

      <Composer
        value={query}
        onChange={(next) => {
          if (next.trim().length > 0) emitGuideEvent("ai-input-engaged");
          setQuery(next);
        }}
        onSend={() => {
          emitGuideEvent("ai-input-engaged");
          void ask(query, quote, null, quotePage);
        }}
        onStop={stop}
        busy={asking}
        disabled={Boolean(askBlocked)}
        placeholder={quote ? "Ask about this passage…" : "Ask about this paper…"}
        autoFocusKey={focusKey}
        quote={quote}
        onRemoveQuote={() => {
          setQuote(null);
          setQuotePage(null);
        }}
        toolbar={
          <LibraryToggle
            checked={includeLibrary}
            onChange={toggleIncludeLibrary}
            disabled={asking}
          />
        }
        hint={
          questionsLeft
            ? `${includeLibrary ? PRIVACY_HINT_LIBRARY : PRIVACY_HINT} ${questionsLeft}.`
            : includeLibrary
              ? PRIVACY_HINT_LIBRARY
              : PRIVACY_HINT
        }
        extra={
          <VoiceButton
            documentId={doc.id}
            currentPage={currentPage}
            disabled={asking}
            disabledReason={voiceBlocked}
            onUsed={() => void refreshUsage()}
            onTranscript={(text) => {
              setQuery((prev) => (prev ? `${prev} ${text}` : text));
              setFocusKey((k) => k + 1);
            }}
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
