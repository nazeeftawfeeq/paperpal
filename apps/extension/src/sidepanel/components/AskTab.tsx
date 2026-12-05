import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  FileDown,
  FileText,
  Loader2,
  Quote,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { DuplicateMatch } from '../../extract/duplicateMatch';
import { isApiError, libraryApi, STORAGE_KEYS } from '../../shared/api/client';
import { streamChatWithContent } from '../../shared/api/sse';
import { WEB_URL } from '../../shared/config';
import {
  isWebClipProcessing,
  type AIConversation,
  type ChatHistoryTurn,
  type ChatWithContentPayload,
  type LibraryIndex,
  type RelatedDocument,
  type UsageSummary,
  type WebClip,
} from '../../shared/types/api';
import type { ExtractedPageData, PageKind } from '../../shared/types/messages';
import { formatResetTime, getAskBlockedReason } from '../hooks/useUsage';
import { Markdown } from './Markdown';

interface AskTabProps {
  pageData: ExtractedPageData | null;
  loadingPage: boolean;
  restricted: boolean;
  isPaperPalPage?: boolean;
  duplicate: DuplicateMatch | null;
  libraryIndex: LibraryIndex | null;
  savedClipOverride: WebClip | null;
  quote: string | null;
  onSetQuote: (text: string | null) => void;
  fetchCurrentSelection: () => Promise<string>;
  usage: UsageSummary | null;
  onRefreshUsage: () => Promise<unknown>;
  onSwitchToLibrary: () => void;
  onRequestSave: () => void;
}

interface ChatEntry {
  id: string;
  query: string;
  quote?: string;
  response: string;
  relatedDocuments: RelatedDocument[];
  streaming?: boolean;
  error?: string;
  errorKind?: 'quota' | 'unavailable' | 'network' | 'generic';
}

function starterPromptsFor(pageKind: PageKind | undefined, hasQuote: boolean): string[] {
  if (hasQuote) {
    return [
      'Explain this passage',
      'Fact-check against my library',
      'Simplify in plain language',
    ];
  }
  if (pageKind === 'academic_paper') {
    return ['Summarize methodology', 'Key limitations', 'Compare with my library'];
  }
  return ['Key takeaways', 'Critique main arguments', 'Compare with my library'];
}

function formatStreamError(error: unknown): {
  message: string;
  kind: 'quota' | 'unavailable' | 'network' | 'generic';
} {
  if (isApiError(error)) {
    if (error.code === 'quota_exceeded') {
      const reset = formatResetTime(error.resetsAt);
      const base = error.detail || 'Daily AI question limit reached.';
      return {
        message: reset && !base.toLowerCase().includes('reset') ? `${base} ${reset}.` : base,
        kind: 'quota',
      };
    }
    if (error.code === 'ai_unavailable') {
      return {
        message: error.detail || 'AI is temporarily unavailable. Please try again later.',
        kind: 'unavailable',
      };
    }
    if (error.code === 'network') {
      return {
        message: error.detail || 'You appear to be offline. Check your connection and try again.',
        kind: 'network',
      };
    }
    return { message: error.detail || 'Could not generate a response.', kind: 'generic' };
  }
  return {
    message: error instanceof Error ? error.message : 'Could not generate a response.',
    kind: 'generic',
  };
}

export function AskTab({
  pageData,
  loadingPage,
  restricted,
  isPaperPalPage = false,
  duplicate,
  libraryIndex,
  savedClipOverride,
  quote,
  onSetQuote,
  fetchCurrentSelection,
  usage,
  onRefreshUsage,
  onSwitchToLibrary,
  onRequestSave,
}: AskTabProps) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [savedClip, setSavedClip] = useState<WebClip | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [includeLibrary, setIncludeLibrary] = useState(true);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectionHint, setSelectionHint] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const entriesRef = useRef<ChatEntry[]>(entries);
  entriesRef.current = entries;

  const blockedReason = getAskBlockedReason(usage);

  // Load persisted "Cross-check with My Library" toggle
  useEffect(() => {
    void chrome.storage?.local
      ?.get([STORAGE_KEYS.INCLUDE_LIBRARY])
      .then((res) => {
        if (typeof res[STORAGE_KEYS.INCLUDE_LIBRARY] === 'boolean') {
          setIncludeLibrary(res[STORAGE_KEYS.INCLUDE_LIBRARY] as boolean);
        }
      })
      .catch(() => {});
  }, []);

  const handleToggleIncludeLibrary = (checked: boolean) => {
    setIncludeLibrary(checked);
    void chrome.storage?.local
      ?.set({ [STORAGE_KEYS.INCLUDE_LIBRARY]: checked })
      .catch(() => {});
  };

  // Resolve whether current URL corresponds to an *owned* saved article (shared clips are read-only)
  const ownedArticleId = useMemo<number | null>(() => {
    if (savedClipOverride && (!pageData || savedClipOverride.url === pageData.url)) {
      return savedClipOverride.id;
    }
    if (duplicate?.kind === 'article') {
      const indexEntry = libraryIndex?.web_clips.find((c) => c.id === duplicate.id);
      if (!indexEntry || indexEntry.my_role === 'owner') {
        return duplicate.id;
      }
    }
    return null;
  }, [duplicate, libraryIndex?.web_clips, pageData, savedClipOverride]);

  // Keep savedClip synced with immediate override from ContextCaptureStrip
  useEffect(() => {
    if (savedClipOverride && (!pageData || savedClipOverride.url === pageData.url)) {
      setSavedClip(savedClipOverride);
    }
  }, [pageData, savedClipOverride]);

  // Reset conversation when navigating to a different URL
  const pageUrlKey = pageData?.url || '';
  const prevUrlRef = useRef(pageUrlKey);
  useEffect(() => {
    if (prevUrlRef.current !== pageUrlKey) {
      prevUrlRef.current = pageUrlKey;
      abortRef.current?.abort();
      abortRef.current = null;
      setStreaming(false);
      setEntries([]);
      setHistoryError(null);
      setSavedClip(null);
      setShowSummary(false);
      setSelectionHint(null);
    }
  }, [pageUrlKey]);

  // Load saved article details & chat history ONLY when the page is already saved (never auto-create)
  useEffect(() => {
    if (!ownedArticleId) {
      setLoadingHistory(false);
      setHistoryError(null);
      return;
    }

    let cancelled = false;
    setLoadingHistory(true);
    setHistoryError(null);

    void Promise.all([
      libraryApi.getWebClip(ownedArticleId).catch(() => null),
      libraryApi.getWebClipChatHistory(ownedArticleId),
    ])
      .then(([clip, historyRows]) => {
        if (cancelled) return;
        if (clip) setSavedClip(clip);
        // Backend returns newest-first (`-created_at`); display oldest -> newest chronologically
        const chronological: AIConversation[] = [...historyRows].reverse();
        if (chronological.length > 0) {
          setEntries(
            chronological.map((row) => ({
              id: String(row.id),
              query: row.user_question,
              quote: row.cited_text || undefined,
              response: row.ai_response,
              relatedDocuments: row.related_documents ?? [],
            }))
          );
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setHistoryError(
          isApiError(err) ? err.detail : 'Could not load previous conversation history.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [ownedArticleId]);

  // Poll saved clip while summary is still being generated
  const pollingClipId = savedClip && isWebClipProcessing(savedClip) ? savedClip.id : null;
  useEffect(() => {
    if (pollingClipId === null) return;
    let cancelled = false;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      void libraryApi
        .getWebClip(pollingClipId)
        .then((latest) => {
          if (cancelled) return;
          setSavedClip(latest);
          if (!isWebClipProcessing(latest) || attempts >= 30) {
            clearInterval(timer);
          }
        })
        .catch(() => {
          if (attempts >= 30) clearInterval(timer);
        });
    }, 3000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [pollingClipId]);

  // Cancel any active stream on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Focus composer when a quote arrives (e.g. from right-click context menu)
  useEffect(() => {
    if (quote) {
      textareaRef.current?.focus();
    }
  }, [quote]);

  // Keep latest message visible
  useEffect(() => {
    if (entries.length > 0 && typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [entries.length, streaming]);

  const stopGenerating = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setEntries((prev) => prev.map((e) => (e.streaming ? { ...e, streaming: false } : e)));
  }, []);

  const submitQuery = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || !pageData || streaming || blockedReason) return;

      const activeQuote = quote?.trim() || undefined;
      const entryId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setInput('');
      setSelectionHint(null);
      if (activeQuote) onSetQuote(null);

      // Snapshot completed prior turns BEFORE appending the new turn (used for ephemeral history)
      const priorHistory: ChatHistoryTurn[] = entriesRef.current
        .filter((e) => !e.streaming && !e.error && e.response.trim().length > 0)
        .slice(-10)
        .map((e) => ({
          user_question: e.query,
          ai_response: e.response,
        }));

      setEntries((prev) => [
        ...prev,
        {
          id: entryId,
          query: trimmed,
          quote: activeQuote,
          response: '',
          relatedDocuments: [],
          streaming: true,
        },
      ]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const payload: ChatWithContentPayload = ownedArticleId
        ? {
            web_clip_id: ownedArticleId,
            query: trimmed,
            quote: activeQuote,
            include_library: includeLibrary,
            include_history: true,
          }
        : {
            url: pageData.url,
            title: pageData.title,
            content: pageData.content,
            metadata: pageData.metadata,
            query: trimmed,
            quote: activeQuote,
            include_library: includeLibrary,
            save_clip: false,
            include_history: true,
            history: priorHistory.length > 0 ? priorHistory : undefined,
          };

      try {
        await streamChatWithContent(payload, {
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === 'related') {
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId ? { ...e, relatedDocuments: event.related_documents } : e
                )
              );
            } else if (event.type === 'delta') {
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId ? { ...e, response: e.response + event.text } : e
                )
              );
            } else if (event.type === 'done') {
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId
                    ? {
                        ...e,
                        id: event.conversation_id ? String(event.conversation_id) : e.id,
                        response: event.ai_response || e.response,
                        relatedDocuments:
                          event.related_documents.length > 0
                            ? event.related_documents
                            : e.relatedDocuments,
                        streaming: false,
                      }
                    : e
                )
              );
            } else if (event.type === 'error') {
              setEntries((prev) =>
                prev.map((e) =>
                  e.id === entryId
                    ? {
                        ...e,
                        streaming: false,
                        error: event.error,
                        errorKind:
                          event.code === 'quota_exceeded'
                            ? 'quota'
                            : event.code === 'ai_unavailable'
                              ? 'unavailable'
                              : 'generic',
                      }
                    : e
                )
              );
            }
          },
        });
      } catch (err) {
        if (!controller.signal.aborted && !(isApiError(err) && err.code === 'aborted')) {
          const formatted = formatStreamError(err);
          setEntries((prev) =>
            prev.map((e) =>
              e.id === entryId
                ? {
                    ...e,
                    streaming: false,
                    error: formatted.message,
                    errorKind: formatted.kind,
                  }
                : e
            )
          );
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setStreaming(false);
        setEntries((prev) => prev.map((e) => (e.streaming ? { ...e, streaming: false } : e)));
        void onRefreshUsage();
      }
    },
    [
      blockedReason,
      includeLibrary,
      onRefreshUsage,
      onSetQuote,
      ownedArticleId,
      pageData,
      quote,
      streaming,
    ]
  );

  const handleSummaryClick = () => {
    if (savedClip) {
      setShowSummary((prev) => !prev);
      return;
    }
    void submitQuery('Summarize key takeaways');
  };

  const handleQuoteSelection = async () => {
    setSelectionHint(null);
    const selected = await fetchCurrentSelection();
    if (selected) {
      onSetQuote(selected);
    } else {
      setSelectionHint('Highlight text on the page first to quote it.');
    }
  };

  const handleCopyMarkdown = async (id: string, markdown: string) => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1800);
    } catch {
      // Clipboard write may fail if focus is lost
    }
  };

  const openDocumentAtPage = (doc: RelatedDocument) => {
    const suffix = doc.best_page ? `?page=${doc.best_page}` : '';
    void chrome.tabs.create({ url: `${WEB_URL}/doc/${doc.id}${suffix}` });
  };

  // Restricted / PaperPal page state
  if (restricted) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Sparkles className="size-6 text-muted-foreground/60" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">
            {isPaperPalPage ? 'You’re already in PaperPal' : 'Ask AI isn’t available here'}
          </p>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {isPaperPalPage
              ? 'Open a paper or article inside PaperPal to use the built-in AI rail, or switch to any web tab to chat with it here.'
              : 'Open an article, paper, or web page to chat with it—or search your saved collection.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onSwitchToLibrary}
          className="inline-flex h-7 items-center rounded-md border border-border bg-secondary px-3 text-xs font-medium text-secondary-foreground hover:bg-accent"
        >
          Go to Library
        </button>
      </div>
    );
  }

  // Direct PDF or HTML-wrapped PDF viewer tab with no readable HTML prose to scrape
  const hasReadableContent = Boolean(pageData?.content && pageData.content.trim().length >= 40);
  const isPdfViewerWithoutText =
    Boolean(pageData) &&
    !ownedArticleId &&
    !hasReadableContent &&
    (pageData!.pageKind === 'direct_pdf' ||
      (pageData!.pageKind === 'academic_paper' && Boolean(pageData!.pdfUrl)));

  if (isPdfViewerWithoutText) {
    const savedDoc = duplicate?.kind === 'document' ? duplicate : null;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <FileText className="size-6 text-primary/70" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">
            {savedDoc ? 'This PDF is in your library' : 'Save this PDF to chat with it'}
          </p>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            {savedDoc
              ? 'Open it in PaperPal’s PDF viewer for page-cited RAG chat, annotations, and private notes.'
              : 'Embedded PDF viewers don’t expose page text to extensions. Save this PDF into PaperPal to read, annotate, and ask AI with citations.'}
          </p>
        </div>
        {savedDoc ? (
          <button
            type="button"
            onClick={() => void chrome.tabs.create({ url: `${WEB_URL}/doc/${savedDoc.id}` })}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <span>Open in PaperPal</span>
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onRequestSave}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
          >
            <FileDown className="size-3.5" aria-hidden="true" />
            <span>{pageData!.pageKind === 'direct_pdf' ? 'Import PDF' : 'Save PDF'}</span>
          </button>
        )}
      </div>
    );
  }

  // Empty non-PDF page with no extractable text (e.g. canvas/image-only pages)
  if (pageData && !ownedArticleId && !pageData.content.trim()) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <Sparkles className="size-6 text-muted-foreground/60" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">No readable text on this page</p>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Open an article, abstract page, or saved paper to chat with its content—or search your
            library instead.
          </p>
        </div>
        <button
          type="button"
          onClick={onSwitchToLibrary}
          className="inline-flex h-7 items-center rounded-md border border-border bg-secondary px-3 text-xs font-medium text-secondary-foreground hover:bg-accent"
        >
          Go to Library
        </button>
      </div>
    );
  }

  const starterPrompts = starterPromptsFor(pageData?.pageKind, Boolean(quote));
  const summaryProcessing = Boolean(savedClip && isWebClipProcessing(savedClip));

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Controls bar: Cross-check with My Library + Page Summary toggle */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2">
        <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] text-muted-foreground select-none hover:text-foreground">
          <input
            type="checkbox"
            checked={includeLibrary}
            onChange={(e) => handleToggleIncludeLibrary(e.target.checked)}
            className="size-3.5 rounded border-input accent-primary"
          />
          <span>Cross-check with My Library</span>
        </label>

        <button
          type="button"
          onClick={handleSummaryClick}
          disabled={!pageData || (!savedClip && (streaming || Boolean(blockedReason)))}
          aria-expanded={savedClip ? showSummary : undefined}
          className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:opacity-50 ${
            showSummary && savedClip
              ? 'border-primary/40 bg-primary/10 text-primary'
              : 'border-border bg-card text-foreground hover:bg-accent'
          }`}
        >
          {summaryProcessing ? (
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="size-3" aria-hidden="true" />
          )}
          <span>{savedClip ? 'Page Summary' : 'Summarize'}</span>
        </button>
      </div>

      {/* Collapsible saved article AI summary */}
      {showSummary && savedClip && (
        <div className="shrink-0 border-b border-border bg-card/70 px-3.5 py-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
              Article Summary
            </span>
            <button
              type="button"
              onClick={() => setShowSummary(false)}
              aria-label="Hide page summary"
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </div>
          {savedClip.summary?.trim() ? (
            <div className="max-h-40 overflow-y-auto text-xs leading-relaxed text-foreground">
              <Markdown text={savedClip.summary.trim()} />
            </div>
          ) : summaryProcessing ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="size-3 animate-spin text-primary" aria-hidden="true" />
              <span>Generating AI summary…</span>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              No AI summary is available for this article yet.
            </p>
          )}
        </div>
      )}

      {/* Conversation messages */}
      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3">
        {(loadingPage && !pageData) || loadingHistory ? (
          <div className="flex items-center gap-2 py-4 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            <span>{loadingHistory ? 'Loading conversation…' : 'Reading page…'}</span>
          </div>
        ) : historyError ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {historyError}
          </div>
        ) : entries.length === 0 ? (
          <div className="space-y-3 pt-1">
            <p className="text-xs leading-relaxed text-muted-foreground">
              {ownedArticleId
                ? 'Ask anything about this saved article. Turns sync with PaperPal’s reader view.'
                : 'Ask anything about this page without saving it to your library.'}
            </p>
            <div className="flex flex-col gap-1.5">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={!pageData || streaming || Boolean(blockedReason)}
                  onClick={() => void submitQuery(prompt)}
                  className="rounded-lg border border-border bg-card/60 px-3 py-2 text-left text-xs text-foreground transition-colors hover:border-primary/30 hover:bg-accent disabled:opacity-50"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className="space-y-2">
              {/* User message */}
              <div className="ml-6 rounded-xl bg-secondary px-3 py-2 text-[12.5px] text-secondary-foreground">
                {entry.quote && (
                  <div className="mb-1.5 line-clamp-3 border-l-2 border-primary/50 pl-2 text-[11px] italic text-muted-foreground">
                    “{entry.quote}”
                  </div>
                )}
                <p className="whitespace-pre-wrap">{entry.query}</p>
              </div>

              {/* AI answer */}
              <div className="space-y-2 rounded-xl border border-border bg-card/70 p-3 text-[12.5px] leading-relaxed text-foreground">
                {entry.streaming && !entry.response ? (
                  <div className="space-y-2 py-1" aria-label="Generating answer">
                    <div className="pp-shimmer h-3 w-4/5 rounded" />
                    <div className="pp-shimmer h-3 w-3/5 rounded" />
                  </div>
                ) : entry.response ? (
                  <div>
                    <Markdown text={entry.response} />
                    {entry.streaming && <span className="pp-stream-cursor" aria-hidden="true" />}
                  </div>
                ) : null}

                {entry.error && (
                  <div
                    role="alert"
                    className={`flex items-start gap-1.5 rounded-md px-2 py-1.5 text-[11.5px] ${
                      entry.errorKind === 'quota' || entry.errorKind === 'unavailable'
                        ? 'border border-warning/35 bg-warning/10 text-foreground'
                        : 'text-destructive'
                    }`}
                  >
                    <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                    <span>{entry.error}</span>
                  </div>
                )}

                {/* Related Library Papers */}
                {entry.relatedDocuments.length > 0 && (
                  <div className="space-y-1.5 border-t border-border pt-2">
                    <p className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
                      Related in your library
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {entry.relatedDocuments.map((doc) => (
                        <button
                          key={`${entry.id}-rel-${doc.id}`}
                          type="button"
                          onClick={() => openDocumentAtPage(doc)}
                          className="group w-full rounded-md border border-border bg-background/80 px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-accent"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <FileText
                                className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary"
                                aria-hidden="true"
                              />
                              <span className="truncate text-xs font-medium text-foreground">
                                {doc.extracted_title || doc.title}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1">
                              {doc.best_page != null && (
                                <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                  p. {doc.best_page}
                                </span>
                              )}
                              <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                                {Math.round(doc.similarity_score * 100)}%
                              </span>
                            </span>
                          </div>
                          {doc.excerpt && (
                            <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                              {doc.excerpt}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Copy Markdown action */}
                {!entry.streaming && entry.response && (
                  <div className="flex justify-end pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyMarkdown(entry.id, entry.response)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {copiedId === entry.id ? (
                        <>
                          <Check className="size-3 text-success" aria-hidden="true" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="size-3" aria-hidden="true" />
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
      <div className="shrink-0 space-y-2 border-t border-border bg-background px-3.5 py-2.5">
        {quote && (
          <div
            data-testid="quoted-selection-card"
            className="flex items-start gap-2 rounded-lg border border-primary/25 bg-accent/60 px-2.5 py-2 text-xs"
          >
            <Quote className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <p className="min-w-0 flex-1 line-clamp-3 text-[11.5px] leading-snug text-foreground">
              “{quote}”
            </p>
            <button
              type="button"
              onClick={() => onSetQuote(null)}
              aria-label="Remove quoted selection"
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {selectionHint && (
          <p className="text-[11px] text-muted-foreground">{selectionHint}</p>
        )}

        {blockedReason ? (
          <div
            role="status"
            className="rounded-lg border border-warning/35 bg-warning/10 px-3 py-2 text-[11.5px] text-foreground"
          >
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
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitQuery(input);
                }
              }}
              placeholder="Ask about this page…"
              aria-label="Ask about this page"
              rows={2}
              disabled={!pageData || streaming}
              className="max-h-28 min-h-[40px] flex-1 resize-none rounded-lg border border-input bg-background px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            />
            {streaming ? (
              <button
                type="button"
                onClick={stopGenerating}
                title="Stop generating"
                aria-label="Stop generating"
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary text-foreground transition-colors hover:bg-accent"
              >
                <Square className="size-3.5 fill-current" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!pageData || !input.trim()}
                title="Send question"
                aria-label="Send question"
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Send className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </form>
        )}

        {/* Composer utility strip: Quote selection + ephemeral indicator */}
        <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
          <button
            type="button"
            onClick={() => void handleQuoteSelection()}
            disabled={!pageData || streaming}
            className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <Quote className="size-3" aria-hidden="true" />
            <span>Quote selection</span>
          </button>

          {!ownedArticleId && pageData && (
            <span className="truncate text-[10.5px]">Temporary chat · unsaved</span>
          )}
        </div>
      </div>
    </div>
  );
}
