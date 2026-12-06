/**
 * Collapsible right rail for the Editorial Reader View (`/article/:id`).
 * Three focused tabs:
 * - Summary: AI summary, processing state, excerpt, and bibliographic details.
 * - Ask AI: Synced multi-turn streaming chat (shared with the Chrome extension side panel),
 *   "Cross-check with My Library", quoted text selection, Stop generating, and clickable
 *   `Related Paper · p. N` links.
 * - Cite: Instant 6-style citation pills (APA, MLA, Chicago, IEEE, Harvard, BibTeX), Copy,
 *   and `.bib` file download.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Quote,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../components/ui/button";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../../components/ui/hover-card";
import { Tip } from "../../components/ui/tooltip";
import {
  askWebClipStream,
  clearAIConversation,
  getWebClipChatHistory,
  type CitationStyle,
  type WebClip,
  type WebClipConversation,
  type WebClipRelatedDocument,
} from "../../lib/api";
import { apiErrorMessage } from "../../lib/errors";
import { cn } from "../../lib/utils";
import { useUsage } from "../../contexts/UsageContext";
import { formatRelativeDate } from "../library/libraryUtils";
import { PaperPalMark, Thinking } from "../viewer/panels/ai/AIMessage";
import { answerAsMarkdown, citesSources, type Source } from "../viewer/panels/ai/citations";
import { LibraryToggle } from "../viewer/panels/ai/LibraryToggle";
import { MarkdownView } from "../viewer/panels/ai/Markdown";
import { RelatedLibraryCards } from "../viewer/panels/ai/RelatedLibraryCards";
import { askBlockedReason, questionsLeftText } from "../viewer/panels/ai/usage";
import { UserBubble } from "../viewer/panels/shared";
import {
  ARTICLE_CITATION_STYLES,
  downloadBibtexFile,
  formatAllArticleCitations,
} from "./articleCitations";
import { sortConversationsChronologically } from "./articlePassage";

export type ArticleRailTab = "summary" | "ai" | "cite";

interface ChatEntry {
  id: string;
  query: string;
  quote?: string;
  response: string;
  sources: Source[];
  relatedDocuments: WebClipRelatedDocument[];
  createdAt: string;
  streaming?: boolean;
  stopped?: boolean;
  error?: string;
}

const STARTER_PROMPTS = [
  "Summarize the main argument",
  "What are the key takeaways?",
  "How does this relate to my library?",
] as const;

function processingStatusLabel(status?: string): string {
  switch (status) {
    case "pending":
      return "Queued for AI summary & indexing…";
    case "summarizing":
      return "Generating AI summary…";
    case "embeddings":
      return "Indexing article for semantic search…";
    default:
      return "Processing article…";
  }
}

function isProcessingClip(status?: string): boolean {
  return status === "pending" || status === "summarizing" || status === "embeddings";
}

function hostnameOf(url: string, fallback = ""): string {
  if (fallback.trim()) return fallback.trim().replace(/^www\./i, "");
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
}

function SummaryTab({ clip }: { clip: WebClip }) {
  const domain = hostnameOf(clip.url, clip.domain);
  const processing = isProcessingClip(clip.processing_status);
  const failed = clip.processing_status === "failed";

  return (
    <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-4 text-sm">
      {processing && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
          <span>{processingStatusLabel(clip.processing_status)}</span>
        </div>
      )}

      {failed && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span>
            AI processing failed for this article. The saved text is still readable.
          </span>
        </div>
      )}

      <section className="space-y-2">
        <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
          <Sparkles className="size-3.5" />
          <span>AI Summary</span>
        </div>
        {clip.summary?.trim() ? (
          <div className="rounded-lg border border-border bg-card/60 p-3.5 text-[13.5px] leading-relaxed text-foreground">
            <MarkdownView text={clip.summary.trim()} />
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-xs text-muted-foreground">
            {processing
              ? "The AI summary will appear here shortly."
              : "No AI summary is available for this article yet."}
          </p>
        )}
      </section>

      {clip.excerpt?.trim() && clip.excerpt.trim() !== clip.summary?.trim() && (
        <section className="space-y-1.5">
          <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Excerpt</h3>
          <p className="text-[13px] leading-relaxed text-muted-foreground">{clip.excerpt.trim()}</p>
        </section>
      )}

      <section className="space-y-2 border-t border-border pt-4">
        <h3 className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">Details</h3>
        <dl className="grid grid-cols-[88px_1fr] gap-y-1.5 text-xs">
          {clip.site_name && (
            <>
              <dt className="text-muted-foreground">Source</dt>
              <dd className="truncate text-foreground">{clip.site_name}</dd>
            </>
          )}
          {clip.author && (
            <>
              <dt className="text-muted-foreground">Author</dt>
              <dd className="text-foreground">{clip.author}</dd>
            </>
          )}
          {clip.published_date && (
            <>
              <dt className="text-muted-foreground">Published</dt>
              <dd className="text-foreground">{clip.published_date}</dd>
            </>
          )}
          {clip.reading_time_minutes != null && clip.reading_time_minutes > 0 && (
            <>
              <dt className="text-muted-foreground">Reading time</dt>
              <dd className="text-foreground">{clip.reading_time_minutes} min read</dd>
            </>
          )}
          {domain && (
            <>
              <dt className="text-muted-foreground">Domain</dt>
              <dd className="truncate">
                <a
                  href={clip.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  {domain}
                  <ExternalLink className="size-3" />
                </a>
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">Saved</dt>
          <dd className="text-foreground">{formatRelativeDate(clip.created_at)}</dd>
        </dl>
      </section>
    </div>
  );
}

function ArticleCitationChip({
  source,
  onHighlightPassage,
}: {
  source: Source;
  onHighlightPassage?: (sourceText: string) => void;
}) {
  return (
    <HoverCard>
      <HoverCardTrigger asChild>
        <button
          type="button"
          data-citation={source.index}
          aria-label={`Source ${source.index}`}
          onClick={() => onHighlightPassage?.(source.text)}
          className="pp-citation mx-px inline-flex h-[1.15rem] min-w-[1.15rem] translate-y-[-0.1em] items-center justify-center rounded-full bg-primary/12 px-1 align-middle text-[10.5px] leading-none font-semibold text-primary tabular-nums transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:bg-primary focus-visible:text-primary-foreground"
        >
          {source.index}
        </button>
      </HoverCardTrigger>
      <HoverCardContent side="top" className="w-80 space-y-1.5" data-testid="citation-card">
        <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
          <span>Source {source.index}</span>
          {onHighlightPassage && <span className="text-primary">Click to show →</span>}
        </div>
        <p
          className="text-sm leading-relaxed"
          style={{ display: "-webkit-box", WebkitLineClamp: 8, WebkitBoxOrient: "vertical", overflow: "hidden" }}
        >
          “{source.text}”
        </p>
      </HoverCardContent>
    </HoverCard>
  );
}

function AskAITab({
  clip,
  isOwner,
  quote,
  onClearQuote,
  backUrl,
  onHighlightPassage,
}: {
  clip: WebClip;
  isOwner: boolean;
  quote: string | null;
  onClearQuote: () => void;
  backUrl: string;
  onHighlightPassage?: (sourceText: string) => void;
}) {
  const { usage, refreshUsage } = useUsage();
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(isOwner);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [includeLibrary, setIncludeLibrary] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mountedRef = useRef(true);

  const blockedReason = askBlockedReason(usage);
  const remainingLabel = questionsLeftText(usage);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isOwner) {
      setLoadingHistory(false);
      setEntries([]);
      return;
    }
    const ac = new AbortController();
    setLoadingHistory(true);
    setHistoryError(null);
    getWebClipChatHistory(clip.id, ac.signal)
      .then((rows: WebClipConversation[]) => {
        if (ac.signal.aborted) return;
        const chronological = sortConversationsChronologically(rows);
        setEntries(
          chronological.map((r) => ({
            id: String(r.id),
            query: r.user_question,
            quote: r.cited_text || undefined,
            response: r.ai_response,
            sources: r.sources ?? [],
            relatedDocuments: r.related_documents ?? [],
            createdAt: r.created_at,
          })),
        );
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        setHistoryError(apiErrorMessage(err, "Couldn't load previous chat history."));
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoadingHistory(false);
      });
    return () => ac.abort();
  }, [clip.id, isOwner]);

  // Cancel any active stream when switching articles or unmounting.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, [clip.id]);

  // Focus the composer when a user selects text and clicks "Ask about selection".
  useEffect(() => {
    if (quote) textareaRef.current?.focus();
  }, [quote]);

  // Auto-grow the composer textarea smoothly as lines are typed.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [input]);

  // Keep the latest message visible while streaming.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: streaming ? "auto" : "smooth", block: "end" });
  }, [entries.length, streaming]);

  const stopGenerating = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const submitQuery = useCallback(
    async (rawQuery: string, explicitQuote?: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || streaming || blockedReason || !isOwner) return;

      const isRetry = explicitQuote !== undefined;
      const activeQuote = (isRetry ? explicitQuote : quote)?.trim() || undefined;
      const entryId = `pending-${Date.now()}`;
      if (!isRetry) {
        setInput("");
        if (activeQuote) onClearQuote();
      }

      const createdAt = new Date().toISOString();
      setEntries((prev) => [
        ...prev,
        {
          id: entryId,
          query: trimmed,
          quote: activeQuote,
          response: "",
          sources: [],
          relatedDocuments: [],
          createdAt,
          streaming: true,
        },
      ]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;
      let streamedText = "";

      try {
        await askWebClipStream(
          {
            web_clip_id: clip.id,
            query: trimmed,
            quote: activeQuote,
            include_library: includeLibrary,
            include_history: true,
          },
          {
            onRelated: (related, sources) => {
              if (!mountedRef.current) return;
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId
                    ? {
                        ...e,
                        relatedDocuments: related,
                        ...(sources ? { sources } : {}),
                      }
                    : e,
                ),
              );
            },
            onDelta: (text) => {
              streamedText += text;
              if (!mountedRef.current) return;
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId ? { ...e, response: e.response + text } : e,
                ),
              );
            },
            onDone: (payload) => {
              if (!mountedRef.current) return;
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId
                    ? {
                        ...e,
                        id: payload.conversation_id ? String(payload.conversation_id) : e.id,
                        response: payload.ai_response || e.response,
                        sources: payload.sources ?? e.sources,
                        relatedDocuments: payload.related_documents ?? e.relatedDocuments,
                        streaming: false,
                      }
                    : e,
                ),
              );
            },
            onError: (message) => {
              if (!mountedRef.current) return;
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId
                    ? { ...e, streaming: false, error: message }
                    : e,
                ),
              );
            },
          },
          controller.signal,
        );
      } catch (err) {
        if (!mountedRef.current) return;
        if (controller.signal.aborted) {
          if (streamedText.trim()) {
            setEntries((prev) =>
              prev.map((e) =>
                e.id === entryId ? { ...e, streaming: false, stopped: true } : e,
              ),
            );
          } else {
            setEntries((prev) => prev.filter((e) => e.id !== entryId));
            if (!isRetry) setInput(rawQuery);
          }
        } else {
          const message = err instanceof Error ? err.message : apiErrorMessage(err, "Couldn't reach AI.");
          setEntries((prev) =>
            prev.map((e) =>
              e.id === entryId
                ? { ...e, streaming: false, error: message }
                : e,
            ),
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        if (mountedRef.current) {
          setStreaming(false);
          setEntries((prev) => prev.map((e) => (e.streaming ? { ...e, streaming: false } : e)));
          void refreshUsage();
        }
      }
    },
    [blockedReason, clip.id, includeLibrary, isOwner, onClearQuote, quote, refreshUsage, streaming],
  );

  const handleCopyAnswer = useCallback(async (entry: ChatEntry) => {
    try {
      await navigator.clipboard.writeText(answerAsMarkdown(entry.response, entry.sources));
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((curr) => (curr === entry.id ? null : curr)), 1600);
    } catch {
      toast.error("Couldn't copy to clipboard");
    }
  }, []);

  const handleClearConversation = useCallback(async () => {
    setClearing(true);
    try {
      await clearAIConversation({ web_clip_id: clip.id });
      if (mountedRef.current) {
        setEntries([]);
        toast.success("Conversation cleared");
      }
    } catch (err) {
      toast.error(apiErrorMessage(err, "Couldn't clear the conversation."));
    } finally {
      if (mountedRef.current) setClearing(false);
    }
  }, [clip.id]);

  if (!isOwner) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
        <Sparkles className="size-6 opacity-50" />
        <p className="font-medium text-foreground">Shared article (read-only)</p>
        <p className="max-w-[240px] text-xs">
          AI chat is only available for articles saved in your own library.
        </p>
      </div>
    );
  }

  const latestId = entries[entries.length - 1]?.id;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-6 overflow-y-auto px-4 pt-4 pb-2" aria-live="polite">
        {loadingHistory ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" />
            <span>Loading conversation…</span>
          </div>
        ) : historyError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {historyError}
          </div>
        ) : entries.length === 0 ? (
          <div className="flex h-full flex-col justify-end gap-4 pb-2">
            <div className="space-y-1.5 px-1">
              <div className="flex items-center gap-2">
                <PaperPalMark />
                <h3 className="text-sm font-semibold">Ask PaperPal about this article</h3>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Answers are grounded in this article with numbered passage links, and can cross-check claims against papers in your library.
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={Boolean(blockedReason)}
                  onClick={() => void submitQuery(prompt)}
                  className="flex w-full items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm transition-colors hover:border-primary/40 hover:bg-accent disabled:opacity-50"
                >
                  <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          entries.map((entry) => {
            const isPending = Boolean(entry.streaming && !entry.response);
            const isWriting = Boolean(entry.streaming && entry.response);
            const isLatest = entry.id === latestId;
            const sources = entry.sources ?? [];
            const byIndex = new Map(sources.map((s) => [s.index, s]));
            const inline = citesSources(entry.response, sources.length);

            return (
              <article key={entry.id} className="space-y-3" aria-label="Question and answer">
                <UserBubble quote={entry.quote}>{entry.query}</UserBubble>

                <div className="group/answer">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <PaperPalMark />
                    <span className="font-medium text-foreground/80">PaperPal</span>
                    {isWriting ? (
                      <span data-testid="ai-streaming-status">· Writing…</span>
                    ) : entry.stopped ? (
                      <span data-testid="ai-stopped-status">· Stopped</span>
                    ) : (
                      !isPending &&
                      entry.createdAt && (
                        <span>· {formatDistanceToNow(new Date(entry.createdAt), { addSuffix: true })}</span>
                      )
                    )}
                  </div>

                  {isPending ? (
                    <Thinking />
                  ) : (
                    <>
                      {entry.response && (
                        <div
                          data-testid="ai-answer"
                          data-streaming={isWriting ? "true" : undefined}
                          className="text-sm leading-relaxed text-foreground"
                        >
                          <MarkdownView
                            text={entry.response}
                            sourceCount={sources.length}
                            renderCitation={(numbers) =>
                              numbers.map((n) => {
                                const source = byIndex.get(n);
                                return source ? (
                                  <ArticleCitationChip
                                    key={n}
                                    source={source}
                                    onHighlightPassage={onHighlightPassage}
                                  />
                                ) : null;
                              })
                            }
                          />
                          {isWriting && <span className="pp-stream-cursor" aria-hidden />}
                        </div>
                      )}

                      {entry.error && (
                        <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 p-2.5 text-xs text-destructive">
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                          <span>{entry.error}</span>
                        </p>
                      )}

                      {/* Model didn't cite inline: offer its retrieved article excerpts underneath. */}
                      {!entry.streaming && !inline && sources.length > 0 && (
                        <div
                          className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
                          data-testid="answer-sources"
                        >
                          <span className="mr-0.5">Sources</span>
                          {sources.map((s) => (
                            <ArticleCitationChip
                              key={s.index}
                              source={s}
                              onHighlightPassage={onHighlightPassage}
                            />
                          ))}
                        </div>
                      )}

                      {entry.relatedDocuments.length > 0 && (
                        <RelatedLibraryCards documents={entry.relatedDocuments} backUrl={backUrl} />
                      )}

                      {!entry.streaming && (entry.response || entry.error) && (
                        <div
                          className={cn(
                            "mt-1 -ml-1.5 flex gap-0.5 transition-opacity duration-150",
                            !isLatest &&
                              "opacity-0 group-hover/answer:opacity-100 group-focus-within/answer:opacity-100 [@media(hover:none)]:opacity-100",
                          )}
                        >
                          {entry.response && (
                            <Tip label={copiedId === entry.id ? "Copied" : "Copy as Markdown"}>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="size-7 text-muted-foreground"
                                aria-label="Copy answer"
                                onClick={() => void handleCopyAnswer(entry)}
                              >
                                {copiedId === entry.id ? <Check /> : <Copy />}
                              </Button>
                            </Tip>
                          )}
                          <Tip label="Ask again">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              className="size-7 text-muted-foreground"
                              aria-label="Retry"
                              disabled={streaming || Boolean(blockedReason)}
                              onClick={() => void submitQuery(entry.query, entry.quote ?? "")}
                            >
                              <RotateCcw />
                            </Button>
                          </Tip>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </article>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 bg-background px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        {blockedReason ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            <span>{blockedReason}</span>
            {entries.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                disabled={streaming || clearing}
                onClick={() => setConfirmClear(true)}
                aria-label="Clear conversation"
                className="size-7 shrink-0 rounded-full text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuery(input);
            }}
            className="rounded-2xl border border-input bg-card shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/25"
          >
            {quote && (
              <div
                className="mx-2 mt-2 flex items-start gap-2 rounded-xl bg-muted py-1.5 pr-1 pl-2.5 text-xs"
                data-testid="article-quote-chip"
              >
                <Quote className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <p className="min-w-0 flex-1 line-clamp-2 text-muted-foreground italic">“{quote}”</p>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-6 rounded-full"
                  onClick={onClearQuote}
                  aria-label="Remove quoted passage"
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            )}

            <div className="px-3.5 pt-2.5 pb-1">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void submitQuery(input);
                  }
                }}
                placeholder={quote ? "Ask about this passage…" : "Ask about this article…"}
                aria-label="Ask about this article"
                rows={1}
                disabled={streaming}
                className="block max-h-36 min-h-7 w-full resize-none bg-transparent text-sm leading-relaxed text-foreground outline-none focus:outline-none focus-visible:outline-none placeholder:text-muted-foreground disabled:opacity-60"
              />
            </div>

            <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1">
              <div className="flex min-w-0 items-center gap-1">
                <LibraryToggle
                  checked={includeLibrary}
                  onChange={setIncludeLibrary}
                  disabled={streaming}
                />
                {entries.length > 0 && (
                  <Tip label="Clear conversation">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={streaming || clearing}
                      onClick={() => setConfirmClear(true)}
                      aria-label="Clear conversation"
                      className="size-7 rounded-full text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </Button>
                  </Tip>
                )}
              </div>

              {streaming ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-sm"
                  onClick={stopGenerating}
                  title="Stop generating"
                  aria-label="Stop generating"
                  className="rounded-full"
                >
                  <Square className="size-3 fill-current" />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon-sm"
                  disabled={!input.trim()}
                  title="Send question"
                  aria-label="Send question"
                  className="rounded-full"
                >
                  <ArrowUp className="size-4" />
                </Button>
              )}
            </div>
          </form>
        )}

        {remainingLabel && !blockedReason && (
          <p className="mt-1.5 px-2 text-center text-[11px] leading-tight text-muted-foreground">
            {remainingLabel}
          </p>
        )}
      </div>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear this conversation?"
        description="Your questions and PaperPal's answers about this article will be deleted. This can't be undone."
        confirmLabel="Clear conversation"
        onConfirm={() => void handleClearConversation()}
      />
    </div>
  );
}

function CiteTab({ clip }: { clip: WebClip }) {
  const [style, setStyle] = useState<CitationStyle>("apa");
  const [copied, setCopied] = useState(false);

  const citations = useMemo(() => formatAllArticleCitations(clip), [clip]);
  const currentText = citations[style];

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(currentText);
      setCopied(true);
      toast.success(`${style.toUpperCase()} citation copied`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("Couldn't copy citation");
    }
  }, [currentText, style]);

  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 text-sm">
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Citation style">
        {ARTICLE_CITATION_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={style === s.id}
            onClick={() => {
              setStyle(s.id);
              setCopied(false);
            }}
            className={cn(
              "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
              style === s.id
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-card text-foreground hover:bg-accent",
            )}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="rounded-lg border border-border bg-card p-3.5">
        <pre
          data-testid="article-citation-text"
          className={cn(
            "whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground select-all",
            style === "bibtex" ? "font-mono text-[12px]" : "font-sans",
          )}
        >
          {currentText}
        </pre>
      </div>

      <div className="flex items-center gap-2">
        <Button type="button" size="sm" className="flex-1 gap-1.5" onClick={() => void handleCopy()}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          {copied ? "Copied" : "Copy citation"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="gap-1.5"
          onClick={() => {
            downloadBibtexFile(citations.bibtex, clip.title);
            toast.success("Downloaded BibTeX (.bib)");
          }}
        >
          <Download className="size-3.5" />
          .bib
        </Button>
      </div>
    </div>
  );
}

export function ArticleRightRail({
  clip,
  isOwner,
  activeTab,
  onTabChange,
  quote,
  onClearQuote,
  backUrl,
  onHighlightPassage,
}: {
  clip: WebClip;
  isOwner: boolean;
  activeTab: ArticleRailTab;
  onTabChange: (tab: ArticleRailTab) => void;
  quote: string | null;
  onClearQuote: () => void;
  backUrl: string;
  onHighlightPassage?: (sourceText: string) => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div
        role="tablist"
        aria-label="Article tools"
        className="flex shrink-0 items-center gap-1 border-b border-border px-3 py-2"
      >
        {(
          [
            { id: "summary", label: "Summary", icon: BookOpen },
            { id: "ai", label: "Ask AI", icon: Sparkles },
            { id: "cite", label: "Cite", icon: Quote },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => onTabChange(id)}
            className={cn(
              "inline-flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors",
              activeTab === id
                ? "bg-secondary text-foreground shadow-xs"
                : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
            )}
          >
            <Icon className="size-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {activeTab === "summary" && <SummaryTab clip={clip} />}
      {activeTab === "ai" && (
        <AskAITab
          clip={clip}
          isOwner={isOwner}
          quote={quote}
          onClearQuote={onClearQuote}
          backUrl={backUrl}
          onHighlightPassage={onHighlightPassage}
        />
      )}
      {activeTab === "cite" && <CiteTab clip={clip} />}
    </div>
  );
}
