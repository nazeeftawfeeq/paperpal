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
import { Link } from "react-router-dom";
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Quote,
  Send,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "../../components/ui/button";
import {
  askWebClipStream,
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
import { MarkdownView } from "../viewer/panels/ai/Markdown";
import { askBlockedReason, questionsLeftText } from "../viewer/panels/ai/usage";
import {
  ARTICLE_CITATION_STYLES,
  downloadBibtexFile,
  formatAllArticleCitations,
} from "./articleCitations";

export type ArticleRailTab = "summary" | "ai" | "cite";

interface ChatEntry {
  id: string;
  query: string;
  quote?: string;
  response: string;
  relatedDocuments: WebClipRelatedDocument[];
  streaming?: boolean;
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

function AskAITab({
  clip,
  isOwner,
  quote,
  onClearQuote,
  backUrl,
}: {
  clip: WebClip;
  isOwner: boolean;
  quote: string | null;
  onClearQuote: () => void;
  backUrl: string;
}) {
  const { usage, refreshUsage } = useUsage();
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(isOwner);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [includeLibrary, setIncludeLibrary] = useState(true);
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const blockedReason = askBlockedReason(usage);
  const remainingLabel = questionsLeftText(usage);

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
        setEntries(
          rows.map((r) => ({
            id: String(r.id),
            query: r.user_question,
            quote: r.cited_text || undefined,
            response: r.ai_response,
            relatedDocuments: r.related_documents ?? [],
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

  // Keep the latest message visible while streaming.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [entries.length, streaming]);

  const stopGenerating = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setEntries((prev) =>
      prev.map((e) => (e.streaming ? { ...e, streaming: false } : e)),
    );
  }, []);

  const submitQuery = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || streaming || blockedReason || !isOwner) return;

      const activeQuote = quote?.trim() || undefined;
      const entryId = `pending-${Date.now()}`;
      setInput("");
      if (activeQuote) onClearQuote();

      setEntries((prev) => [
        ...prev,
        {
          id: entryId,
          query: trimmed,
          quote: activeQuote,
          response: "",
          relatedDocuments: [],
          streaming: true,
        },
      ]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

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
            onRelated: (related) => {
              setEntries((prev) =>
                prev.map((e) => (e.id === entryId ? { ...e, relatedDocuments: related } : e)),
              );
            },
            onDelta: (text) => {
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId ? { ...e, response: e.response + text } : e,
                ),
              );
            },
            onDone: (payload) => {
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId
                    ? {
                        ...e,
                        id: payload.conversation_id ? String(payload.conversation_id) : e.id,
                        response: payload.ai_response || e.response,
                        relatedDocuments: payload.related_documents ?? e.relatedDocuments,
                        streaming: false,
                      }
                    : e,
                ),
              );
            },
            onError: (message) => {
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
        if (!controller.signal.aborted) {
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
        setStreaming(false);
        setEntries((prev) => prev.map((e) => (e.streaming ? { ...e, streaming: false } : e)));
        void refreshUsage();
      }
    },
    [blockedReason, clip.id, includeLibrary, isOwner, onClearQuote, quote, refreshUsage, streaming],
  );

  const handleCopyAnswer = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      toast.error("Couldn't copy to clipboard");
    }
  }, []);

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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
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
          <div className="space-y-3 pt-2">
            <p className="text-xs leading-relaxed text-muted-foreground">
              Ask about this article, highlight a passage to quote it, or cross-check claims against papers in your library.
            </p>
            <div className="flex flex-col gap-1.5">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={Boolean(blockedReason)}
                  onClick={() => void submitQuery(prompt)}
                  className="rounded-lg border border-border bg-card/60 px-3 py-2 text-left text-xs text-foreground transition-colors hover:bg-accent disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="space-y-2.5">
              {/* User message */}
              <div className="ml-6 rounded-xl bg-secondary px-3 py-2 text-[13px] text-secondary-foreground">
                {entry.quote && (
                  <div className="mb-1.5 border-l-2 border-primary/50 pl-2 text-[11.5px] italic text-muted-foreground line-clamp-3">
                    “{entry.quote}”
                  </div>
                )}
                <p className="whitespace-pre-wrap">{entry.query}</p>
              </div>

              {/* AI answer */}
              <div className="space-y-2 rounded-xl border border-border bg-card/70 p-3 text-[13.5px] leading-relaxed text-foreground">
                {entry.streaming && !entry.response ? (
                  <div className="space-y-2 py-1" aria-label="Generating answer">
                    <div className="pp-shimmer h-3 w-4/5 rounded" />
                    <div className="pp-shimmer h-3 w-3/5 rounded" />
                  </div>
                ) : entry.response ? (
                  <div>
                    <MarkdownView text={entry.response} />
                    {entry.streaming && <span className="pp-stream-cursor" aria-hidden />}
                  </div>
                ) : null}

                {entry.error && (
                  <p className="flex items-start gap-1.5 text-xs text-destructive">
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                    <span>{entry.error}</span>
                  </p>
                )}

                {entry.relatedDocuments.length > 0 && (
                  <div className="space-y-1.5 border-t border-border pt-2.5">
                    <p className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
                      From your library
                    </p>
                    <div className="flex flex-col gap-1">
                      {entry.relatedDocuments.map((doc) => (
                        <Link
                          key={`${entry.id}-rel-${doc.id}`}
                          to={doc.best_page ? `/doc/${doc.id}?page=${doc.best_page}` : `/doc/${doc.id}`}
                          state={{ from: backUrl }}
                          className="group flex items-center justify-between gap-2 rounded-md border border-border bg-background/70 px-2.5 py-1.5 text-xs transition-colors hover:border-primary/40 hover:bg-accent"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <FileText className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" />
                            <span className="truncate font-medium text-foreground">{doc.title}</span>
                          </span>
                          {doc.best_page != null && (
                            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground">
                              p. {doc.best_page}
                            </span>
                          )}
                        </Link>
                      ))}
                    </div>
                  </div>
                )}

                {!entry.streaming && entry.response && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyAnswer(entry.id, entry.response)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {copiedId === entry.id ? (
                        <>
                          <Check className="size-3" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <div className="shrink-0 border-t border-border bg-background p-3 space-y-2">
        {quote && (
          <div
            className="flex items-start gap-2 rounded-lg border border-primary/25 bg-accent/50 px-2.5 py-2 text-xs"
            data-testid="article-quote-chip"
          >
            <Quote className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <p className="min-w-0 flex-1 line-clamp-3 text-foreground">“{quote}”</p>
            <button
              type="button"
              onClick={onClearQuote}
              aria-label="Remove quoted passage"
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        <label className="flex items-center gap-2 text-xs text-muted-foreground select-none cursor-pointer">
          <input
            type="checkbox"
            checked={includeLibrary}
            onChange={(e) => setIncludeLibrary(e.target.checked)}
            className="size-3.5 rounded border-input accent-primary"
          />
          <span>Cross-check with My Library</span>
        </label>

        {blockedReason ? (
          <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
            {blockedReason}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuery(input);
            }}
            className="flex items-end gap-1.5"
          >
            <textarea
              ref={textareaRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submitQuery(input);
                }
              }}
              placeholder="Ask about this article…"
              rows={2}
              disabled={streaming}
              className="max-h-32 min-h-[42px] flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
            {streaming ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={stopGenerating}
                title="Stop generating"
                aria-label="Stop generating"
                className="size-9 shrink-0"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                disabled={!input.trim()}
                title="Send question"
                aria-label="Send question"
                className="size-9 shrink-0"
              >
                <Send className="size-3.5" />
              </Button>
            )}
          </form>
        )}

        {remainingLabel && !blockedReason && (
          <p className="text-[11px] text-muted-foreground">{remainingLabel}</p>
        )}
      </div>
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
}: {
  clip: WebClip;
  isOwner: boolean;
  activeTab: ArticleRailTab;
  onTabChange: (tab: ArticleRailTab) => void;
  quote: string | null;
  onClearQuote: () => void;
  backUrl: string;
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
        />
      )}
      {activeTab === "cite" && <CiteTab clip={clip} />}
    </div>
  );
}
