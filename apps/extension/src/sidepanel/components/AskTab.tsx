import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  ArrowUpRight,
  Check,
  Copy,
  FileDown,
  FileText,
  Library,
  Loader2,
  Quote,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { DuplicateMatch } from '../../extract/duplicateMatch';
import { isApiError, libraryApi, STORAGE_KEYS } from '../../shared/api/client';
import { pollDocumentProcessing } from '../../shared/api/pdfUpload';
import { streamAskDocument, streamChatWithContent } from '../../shared/api/sse';
import { WEB_URL } from '../../shared/config';
import { semanticMatchTier } from '../../shared/semanticDisplay';
import {
  isWebClipProcessing,
  type AIConversation,
  type AIConversationSource,
  type ChatHistoryTurn,
  type ChatWithContentPayload,
  type DocumentProcessingStatusItem,
  type LibraryIndex,
  type RelatedDocument,
  type UsageSummary,
  type WebClip,
} from '../../shared/types/api';
import type { ExtractedPageData, PageKind } from '../../shared/types/messages';
import { formatResetTime, getAskBlockedReason } from '../hooks/useUsage';
import { CitationChip } from './CitationChip';
import { answerAsMarkdown, citesSources } from './citations';
import { Markdown } from './Markdown';

interface AskTabProps {
  pageData: ExtractedPageData | null;
  loadingPage: boolean;
  restricted: boolean;
  isPaperPalPage?: boolean;
  duplicate: DuplicateMatch | null;
  libraryIndex: LibraryIndex | null;
  savedClipOverride: WebClip | null;
  savedDocIdOverride?: number | null;
  quote: string | null;
  onSetQuote: (text: string | null) => void;
  fetchCurrentSelection: () => Promise<string>;
  usage: UsageSummary | null;
  onRefreshUsage: () => Promise<unknown>;
  onRefreshLibrary?: () => Promise<unknown>;
  onSwitchToLibrary: () => void;
  onRequestSave: () => void;
}

interface ChatEntry {
  id: string;
  query: string;
  quote?: string;
  response: string;
  sources: AIConversationSource[];
  relatedDocuments: RelatedDocument[];
  createdAt?: string;
  streaming?: boolean;
  stopped?: boolean;
  error?: string;
  errorKind?: 'quota' | 'unavailable' | 'network' | 'generic';
}

function PaperPalMark() {
  return (
    <span
      className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/12 text-primary"
      aria-hidden="true"
    >
      <Sparkles className="size-3" />
    </span>
  );
}

function sortConversationsChronologically(rows: readonly AIConversation[]): AIConversation[] {
  return [...rows].sort((a, b) => {
    const aTime = Date.parse(a.created_at || '');
    const bTime = Date.parse(b.created_at || '');
    if (!Number.isNaN(aTime) && !Number.isNaN(bTime) && aTime !== bTime) {
      return aTime - bTime;
    }
    return a.id - b.id;
  });
}

function formatRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function documentIndexingLabel(status: string): string {
  switch (status) {
    case 'pending':
      return 'Queued for processing…';
    case 'extracting':
      return 'Extracting PDF text…';
    case 'ocr':
      return 'Running OCR…';
    case 'metadata':
      return 'Extracting metadata…';
    case 'summarizing':
      return 'Generating summary…';
    case 'embeddings':
    case 'terms':
      return 'Building passage index…';
    default:
      return 'Indexing PDF for AI chat…';
  }
}

function starterPromptsFor(
  pageKind: PageKind | undefined,
  hasQuote: boolean,
  isSavedPaper: boolean
): string[] {
  if (hasQuote) {
    return [
      'Explain this passage',
      'Fact-check against my library',
      'Simplify in plain language',
    ];
  }
  if (isSavedPaper || pageKind === 'academic_paper') {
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
  savedDocIdOverride = null,
  quote,
  onSetQuote,
  fetchCurrentSelection,
  usage,
  onRefreshUsage,
  onRefreshLibrary,
  onSwitchToLibrary,
  onRequestSave,
}: AskTabProps) {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [savedClip, setSavedClip] = useState<WebClip | null>(null);
  const [polledDocStatus, setPolledDocStatus] = useState<DocumentProcessingStatusItem | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [includeLibrary, setIncludeLibrary] = useState(true);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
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

  // Priority 1: Saved Paper (`duplicate.kind === 'document'` or freshly uploaded PDF)
  const savedDocId = useMemo<number | null>(() => {
    if (typeof savedDocIdOverride === 'number' && savedDocIdOverride > 0) {
      return savedDocIdOverride;
    }
    if (duplicate?.kind === 'document') {
      return duplicate.id;
    }
    return null;
  }, [duplicate, savedDocIdOverride]);

  const savedDocIndexEntry = useMemo(
    () =>
      savedDocId !== null
        ? (libraryIndex?.documents.find((d) => d.id === savedDocId) ?? null)
        : null,
    [libraryIndex?.documents, savedDocId]
  );

  // Effective processing status for a saved paper
  const activePolledStatus =
    polledDocStatus && polledDocStatus.id === savedDocId ? polledDocStatus : null;
  const savedDocStatus =
    savedDocId === null
      ? null
      : (activePolledStatus?.processing_status ??
        savedDocIndexEntry?.processing_status ??
        (savedDocIdOverride === savedDocId ? 'pending' : 'completed'));
  const savedDocAiSkipped = Boolean(
    activePolledStatus?.ai_skipped ?? savedDocIndexEntry?.ai_skipped ?? false
  );
  const savedDocProcessingError =
    activePolledStatus?.processing_error || savedDocIndexEntry?.processing_error || '';

  const isDocProcessing =
    savedDocId !== null && savedDocStatus !== 'completed' && savedDocStatus !== 'failed';
  const isDocFailed = savedDocId !== null && savedDocStatus === 'failed';
  const isDocAiSkipped = savedDocId !== null && savedDocStatus === 'completed' && savedDocAiSkipped;
  const docChatDisabled = isDocProcessing || isDocFailed || isDocAiSkipped;

  // Priority 2: Owned Saved Article (shared articles are read-only; saved PDF takes precedence)
  const ownedArticleId = useMemo<number | null>(() => {
    if (savedDocId !== null) return null;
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
  }, [duplicate, libraryIndex?.web_clips, pageData, savedClipOverride, savedDocId]);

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
      setPolledDocStatus(null);
      setShowSummary(false);
      setConfirmClear(false);
      setClearError(null);
      setSelectionHint(null);
    }
  }, [pageUrlKey]);

  // Reset polled status when switching to a different saved document id
  useEffect(() => {
    setPolledDocStatus((prev) => (prev && prev.id === savedDocId ? prev : null));
  }, [savedDocId]);

  // Poll saved PDF processing status until completed or failed, unlocking chat automatically
  useEffect(() => {
    if (savedDocId === null || !isDocProcessing) return;
    const ac = new AbortController();
    void pollDocumentProcessing(savedDocId, {
      signal: ac.signal,
      intervalMs: 2500,
      onStatus: (entry) => {
        if (!ac.signal.aborted) {
          setPolledDocStatus(entry);
        }
      },
    }).then((finalEntry) => {
      if (!ac.signal.aborted && finalEntry?.processing_status === 'completed') {
        void onRefreshLibrary?.();
      }
    });
    return () => {
      ac.abort();
    };
  }, [isDocProcessing, onRefreshLibrary, savedDocId]);

  // Load synced history for Saved Paper (`ask_ai`) or Owned Saved Article (`chat_history`)
  useEffect(() => {
    if (savedDocId === null && ownedArticleId === null) {
      setLoadingHistory(false);
      setHistoryError(null);
      return;
    }

    const ac = new AbortController();
    let cancelled = false;
    setLoadingHistory(true);
    setHistoryError(null);

    if (savedDocId !== null) {
      void libraryApi
        .getDocumentChatHistory(savedDocId, ac.signal)
        .then((historyRows) => {
          if (cancelled) return;
          const chronological = sortConversationsChronologically(historyRows);
          if (chronological.length > 0) {
            setEntries(
              chronological.map((row) => ({
                id: String(row.id),
                query: row.user_question,
                quote: row.cited_text || undefined,
                response: row.ai_response,
                sources: row.sources ?? [],
                relatedDocuments: row.related_documents ?? [],
                createdAt: row.created_at,
              }))
            );
          }
        })
        .catch((err) => {
          if (cancelled || (isApiError(err) && err.code === 'aborted')) return;
          setHistoryError(
            isApiError(err) ? err.detail : 'Could not load previous conversation history.'
          );
        })
        .finally(() => {
          if (!cancelled) setLoadingHistory(false);
        });

      return () => {
        cancelled = true;
        ac.abort();
      };
    }

    // Owned saved article
    const clipId = ownedArticleId!;
    void Promise.all([
      libraryApi.getWebClip(clipId).catch(() => null),
      libraryApi.getWebClipChatHistory(clipId, ac.signal),
    ])
      .then(([clip, historyRows]) => {
        if (cancelled) return;
        if (clip) setSavedClip(clip);
        const chronological = sortConversationsChronologically(historyRows);
        if (chronological.length > 0) {
          setEntries(
            chronological.map((row) => ({
              id: String(row.id),
              query: row.user_question,
              quote: row.cited_text || undefined,
              response: row.ai_response,
              sources: row.sources ?? [],
              relatedDocuments: row.related_documents ?? [],
              createdAt: row.created_at,
            }))
          );
        }
      })
      .catch((err) => {
        if (cancelled || (isApiError(err) && err.code === 'aborted')) return;
        setHistoryError(
          isApiError(err) ? err.detail : 'Could not load previous conversation history.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
      ac.abort();
    };
  }, [ownedArticleId, savedDocId]);

  // Poll saved article while summary/embeddings are still being generated
  const pollingClipId =
    savedDocId === null && savedClip && isWebClipProcessing(savedClip) ? savedClip.id : null;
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

  // Auto-grow the composer textarea smoothly as lines are typed
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input]);

  // Keep latest message visible
  useEffect(() => {
    if (entries.length > 0 && typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [entries.length, streaming]);

  const stopGenerating = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const submitQuery = useCallback(
    async (rawQuery: string, explicitQuote?: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || streaming || blockedReason) return;
      if (savedDocId === null && !pageData) return;
      if (savedDocId !== null && docChatDisabled) return;

      const isRetry = explicitQuote !== undefined;
      const activeQuote = (isRetry ? explicitQuote : quote)?.trim() || undefined;
      const entryId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      if (!isRetry) {
        setInput('');
        if (activeQuote) onSetQuote(null);
      }
      setSelectionHint(null);
      setConfirmClear(false);
      setClearError(null);

      // Snapshot completed prior turns BEFORE appending the new turn (used for ephemeral history)
      const priorHistory: ChatHistoryTurn[] = entriesRef.current
        .filter((e) => !e.streaming && !e.error && e.response.trim().length > 0)
        .slice(-10)
        .map((e) => ({
          user_question: e.query,
          ai_response: e.response,
        }));

      const createdAt = new Date().toISOString();
      setEntries((prev) => [
        ...prev,
        {
          id: entryId,
          query: trimmed,
          quote: activeQuote,
          response: '',
          sources: [],
          relatedDocuments: [],
          createdAt,
          streaming: true,
        },
      ]);
      setStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;
      let streamedText = '';

      try {
        if (savedDocId !== null) {
          await streamAskDocument(
            {
              document_id: savedDocId,
              query: trimmed,
              quote: activeQuote,
              include_history: true,
              include_library: includeLibrary,
            },
            {
              signal: controller.signal,
              onEvent: (event) => {
                if (event.type === 'sources') {
                  setEntries((prev) =>
                    prev.map((e) =>
                      e.id === entryId
                        ? {
                            ...e,
                            sources: event.sources,
                            relatedDocuments: event.related_documents,
                          }
                        : e
                    )
                  );
                } else if (event.type === 'delta') {
                  streamedText += event.text;
                  setEntries((prev) =>
                    prev.map((e) =>
                      e.id === entryId ? { ...e, response: e.response + event.text } : e
                    )
                  );
                } else if (event.type === 'done') {
                  const conv = event.conversation;
                  setEntries((prev) =>
                    prev.map((e) =>
                      e.id === entryId
                        ? {
                            ...e,
                            id: conv.id ? String(conv.id) : e.id,
                            response: conv.ai_response || e.response,
                            sources:
                              conv.sources && conv.sources.length > 0 ? conv.sources : e.sources,
                            relatedDocuments:
                              conv.related_documents && conv.related_documents.length > 0
                                ? conv.related_documents
                                : e.relatedDocuments,
                            createdAt: conv.created_at || e.createdAt,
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
            }
          );
        } else {
          const payload: ChatWithContentPayload = ownedArticleId
            ? {
                web_clip_id: ownedArticleId,
                query: trimmed,
                quote: activeQuote,
                include_library: includeLibrary,
                include_history: true,
              }
            : {
                url: pageData!.url,
                title: pageData!.title,
                content: pageData!.content,
                metadata: pageData!.metadata,
                query: trimmed,
                quote: activeQuote,
                include_library: includeLibrary,
                save_clip: false,
                include_history: true,
                history: priorHistory.length > 0 ? priorHistory : undefined,
              };

          await streamChatWithContent(payload, {
            signal: controller.signal,
            onEvent: (event) => {
              if (event.type === 'related') {
                setEntries((prev) =>
                  prev.map((e) =>
                    e.id === entryId
                      ? {
                          ...e,
                          relatedDocuments: event.related_documents,
                          ...(event.sources ? { sources: event.sources } : {}),
                        }
                      : e
                  )
                );
              } else if (event.type === 'delta') {
                streamedText += event.text;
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
                          sources:
                            event.sources && event.sources.length > 0 ? event.sources : e.sources,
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
        }
      } catch (err) {
        if (controller.signal.aborted || (isApiError(err) && err.code === 'aborted')) {
          if (streamedText.trim()) {
            setEntries((prev) =>
              prev.map((e) => (e.id === entryId ? { ...e, streaming: false, stopped: true } : e))
            );
          } else {
            setEntries((prev) => prev.filter((e) => e.id !== entryId));
            if (!isRetry) setInput(rawQuery);
          }
        } else {
          // If ask_ai reports missing embeddings while processing, check status to engage live polling
          if (
            savedDocId !== null &&
            isApiError(err) &&
            err.status === 400 &&
            /no embeddings/i.test(err.detail)
          ) {
            void libraryApi
              .getProcessingStatuses([savedDocId])
              .then((rows) => {
                const match = rows.find((r) => r.id === savedDocId);
                if (match) setPolledDocStatus(match);
              })
              .catch(() => {});
          }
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
      docChatDisabled,
      includeLibrary,
      onRefreshUsage,
      onSetQuote,
      ownedArticleId,
      pageData,
      quote,
      savedDocId,
      streaming,
    ]
  );

  const handleClearConversation = useCallback(async () => {
    setClearError(null);
    if (savedDocId === null && ownedArticleId === null) {
      setEntries([]);
      setConfirmClear(false);
      return;
    }

    setClearing(true);
    try {
      await libraryApi.clearConversation(
        savedDocId !== null ? { document_id: savedDocId } : { web_clip_id: ownedArticleId! }
      );
      setEntries([]);
      setConfirmClear(false);
    } catch (err) {
      setClearError(isApiError(err) ? err.detail : 'Could not clear the conversation.');
    } finally {
      setClearing(false);
    }
  }, [ownedArticleId, savedDocId]);

  const handleSummaryClick = () => {
    if (savedDocId === null && savedClip) {
      setShowSummary((prev) => !prev);
      return;
    }
    void submitQuery(
      savedDocId !== null
        ? 'Summarize the main contributions and methodology of this paper'
        : 'Summarize key takeaways'
    );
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

  const handleCopyMarkdown = async (entry: ChatEntry) => {
    try {
      await navigator.clipboard.writeText(answerAsMarkdown(entry.response, entry.sources));
      setCopiedId(entry.id);
      setTimeout(() => setCopiedId((curr) => (curr === entry.id ? null : curr)), 1800);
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

  // Unsaved direct PDF or HTML-wrapped PDF viewer tab with no readable HTML prose
  // (Saved PDFs bypass this wall and enter Saved Paper `ask_ai` mode!)
  const hasReadableContent = Boolean(pageData?.content && pageData.content.trim().length >= 40);
  const isUnsavedPdfWithoutText =
    savedDocId === null &&
    ownedArticleId === null &&
    Boolean(pageData) &&
    !hasReadableContent &&
    (pageData!.pageKind === 'direct_pdf' ||
      (pageData!.pageKind === 'academic_paper' && Boolean(pageData!.pdfUrl)));

  if (isUnsavedPdfWithoutText) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <FileText className="size-6 text-primary/70" aria-hidden="true" />
        <div className="space-y-1">
          <p className="text-xs font-medium text-foreground">
            Import PDF to chat with page citations
          </p>
          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Embedded PDF viewers don’t expose page text to extensions. Save this PDF into PaperPal
            to ask AI with page citations synced across your library.
          </p>
        </div>
        <button
          type="button"
          onClick={onRequestSave}
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
        >
          <FileDown className="size-3.5" aria-hidden="true" />
          <span>{pageData!.pageKind === 'direct_pdf' ? 'Import PDF' : 'Save PDF'}</span>
        </button>
      </div>
    );
  }

  // Empty unsaved non-PDF page with no extractable text (e.g. canvas/image-only pages)
  if (savedDocId === null && ownedArticleId === null && pageData && !pageData.content.trim()) {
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

  const starterPrompts = starterPromptsFor(pageData?.pageKind, Boolean(quote), savedDocId !== null);
  const summaryProcessing = Boolean(
    savedDocId === null && savedClip && isWebClipProcessing(savedClip)
  );
  const showSavedClipSummaryButton = savedDocId === null && Boolean(savedClip);
  const canQuoteSelection = Boolean(pageData) && pageData?.pageKind !== 'direct_pdf';
  const composerDisabled =
    streaming ||
    Boolean(blockedReason) ||
    docChatDisabled ||
    (savedDocId === null && !pageData);
  const latestId = entries[entries.length - 1]?.id;

  const placeholderText =
    savedDocId !== null
      ? 'Ask about this paper…'
      : ownedArticleId !== null
        ? 'Ask about this article…'
        : 'Ask about this page…';

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      {/* Controls bar: Cross-check library pill + Clear + Summary */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3.5 py-2">
        <button
          type="button"
          role="switch"
          aria-checked={includeLibrary}
          aria-label="Cross-check with My Library"
          data-testid="include-library-toggle"
          title={
            includeLibrary
              ? 'Cross-checking answers against your library'
              : 'Cross-check answers with related papers in your library'
          }
          onClick={() => handleToggleIncludeLibrary(!includeLibrary)}
          className={`inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium select-none transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            includeLibrary
              ? 'border-primary/35 bg-primary/10 text-primary hover:bg-primary/15'
              : 'border-border/80 bg-transparent text-muted-foreground hover:border-border hover:bg-muted/70 hover:text-foreground'
          }`}
        >
          <Library className="size-3 shrink-0" aria-hidden="true" />
          <span>My library</span>
          {includeLibrary && <Check className="size-2.5 shrink-0" aria-hidden="true" />}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setClearError(null);
                setConfirmClear((prev) => !prev);
              }}
              disabled={streaming || clearing}
              aria-label="Clear conversation"
              title="Clear conversation"
              className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-destructive disabled:opacity-50"
            >
              <Trash2 className="size-3" aria-hidden="true" />
              <span>Clear</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSummaryClick}
            disabled={
              (!showSavedClipSummaryButton && composerDisabled) ||
              (savedDocId === null && !pageData)
            }
            aria-expanded={showSavedClipSummaryButton ? showSummary : undefined}
            className={`inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors disabled:opacity-50 ${
              showSummary && showSavedClipSummaryButton
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'border-border bg-card text-foreground hover:bg-accent'
            }`}
          >
            {summaryProcessing ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="size-3" aria-hidden="true" />
            )}
            <span>{showSavedClipSummaryButton ? 'Page Summary' : 'Summarize'}</span>
          </button>
        </div>
      </div>

      {/* Inline Clear confirmation bar */}
      {confirmClear && (
        <div
          role="region"
          aria-label="Confirm clear conversation"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/60 px-3.5 py-2 text-[11.5px]"
        >
          <span className="text-foreground">Clear this conversation?</span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={clearing}
              onClick={() => {
                setConfirmClear(false);
                setClearError(null);
              }}
              className="rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClearConversation()}
              className="inline-flex items-center gap-1 rounded-md bg-destructive px-2 py-0.5 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {clearing && <Loader2 className="size-3 animate-spin" aria-hidden="true" />}
              <span>Confirm clear</span>
            </button>
          </div>
        </div>
      )}

      {clearError && (
        <div
          role="alert"
          className="shrink-0 border-b border-destructive/30 bg-destructive/5 px-3.5 py-1.5 text-[11px] text-destructive"
        >
          {clearError}
        </div>
      )}

      {/* Quiet sync context indicator for Saved Paper or Saved Article */}
      {(savedDocId !== null || ownedArticleId !== null) && (
        <div
          data-testid="ask-sync-indicator"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/30 px-3.5 py-1.5 text-[11px] text-muted-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <FileText className="size-3 shrink-0 text-primary" aria-hidden="true" />
            <span className="truncate">
              {savedDocId !== null ? 'Synced with saved PDF' : 'Synced with saved article'}
            </span>
          </span>
          <button
            type="button"
            onClick={() =>
              void chrome.tabs.create({
                url:
                  savedDocId !== null
                    ? `${WEB_URL}/doc/${savedDocId}`
                    : `${WEB_URL}/article/${ownedArticleId}`,
              })
            }
            className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary hover:underline"
          >
            <span>{savedDocId !== null ? 'Open in PaperPal' : 'Open in Reader'}</span>
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Collapsible saved article AI summary */}
      {showSummary && showSavedClipSummaryButton && savedClip && (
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

      {/* Live indexing / failure / AI-skipped banners for Saved Paper */}
      {isDocProcessing && (
        <div
          role="status"
          data-testid="pdf-indexing-banner"
          className="mx-3.5 mt-3 flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs text-muted-foreground"
        >
          <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium text-foreground">Indexing PDF for AI chat…</p>
            <p className="text-[11px] leading-snug">
              {documentIndexingLabel(savedDocStatus || 'pending')} Chat will unlock automatically
              when ready.
            </p>
          </div>
        </div>
      )}

      {isDocFailed && (
        <div
          role="alert"
          className="mx-3.5 mt-3 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="font-medium">PDF processing failed</p>
            <p className="text-[11px] leading-snug">
              {savedDocProcessingError ||
                'Retry processing this paper from PaperPal to enable AI chat.'}
            </p>
          </div>
        </div>
      )}

      {isDocAiSkipped && (
        <div
          role="status"
          className="mx-3.5 mt-3 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground"
        >
          PaperPal’s AI was paused when this paper was processed, so it can’t answer questions about
          it yet. Retry processing from your library once AI is back.
        </div>
      )}

      {/* Conversation messages */}
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3.5 py-3" aria-live="polite">
        {(loadingPage && !pageData && savedDocId === null) || loadingHistory ? (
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
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <PaperPalMark />
                <h3 className="text-[12.5px] font-semibold text-foreground">
                  {savedDocId !== null
                    ? 'Ask PaperPal about this paper'
                    : ownedArticleId !== null
                      ? 'Ask PaperPal about this article'
                      : 'Ask PaperPal about this page'}
                </h3>
              </div>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {savedDocId !== null
                  ? 'Full-paper Q&A with clickable page citations, synced with PaperPal’s PDF viewer.'
                  : ownedArticleId !== null
                    ? 'Grounded in this saved article with numbered passage citations, synced with PaperPal’s reader view.'
                    : 'Ask anything about this page without saving it to your library.'}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  disabled={composerDisabled}
                  onClick={() => void submitQuery(prompt)}
                  className="flex items-center gap-2 rounded-lg border border-border bg-card/60 px-3 py-2 text-left text-xs text-foreground transition-colors hover:border-primary/35 hover:bg-accent disabled:opacity-50"
                >
                  <Sparkles className="size-3 shrink-0 text-primary" aria-hidden="true" />
                  <span>{prompt}</span>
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
            const relTime = !isPending && !isWriting && !entry.stopped ? formatRelativeTime(entry.createdAt) : '';

            return (
              <article key={entry.id} className="space-y-2.5" aria-label="Question and answer">
                {/* User message */}
                <div className="ml-6 rounded-xl bg-secondary px-3 py-2 text-[12.5px] text-secondary-foreground">
                  {entry.quote && (
                    <div className="mb-1.5 line-clamp-3 border-l-2 border-primary/50 pl-2 text-[11px] italic text-muted-foreground">
                      “{entry.quote}”
                    </div>
                  )}
                  <p className="whitespace-pre-wrap">{entry.query}</p>
                </div>

                {/* Editorial full-width AI answer */}
                <div className="group/answer space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <PaperPalMark />
                    <span className="font-medium text-foreground/85">PaperPal</span>
                    {isWriting ? (
                      <span data-testid="ai-streaming-status">· Writing…</span>
                    ) : entry.stopped ? (
                      <span data-testid="ai-stopped-status">· Stopped</span>
                    ) : (
                      relTime && <span>· {relTime}</span>
                    )}
                  </div>

                  {isPending ? (
                    <div className="space-y-2 pt-1" role="status" aria-label="Generating answer">
                      <div className="pp-shimmer h-3 w-[92%] rounded-full" />
                      <div className="pp-shimmer h-3 w-[78%] rounded-full" />
                      <div className="pp-shimmer h-3 w-[56%] rounded-full" />
                    </div>
                  ) : (
                    <>
                      {entry.response && (
                        <div
                          data-testid="ai-answer"
                          data-streaming={isWriting ? 'true' : undefined}
                          className="text-[12.5px] leading-relaxed text-foreground"
                        >
                          <Markdown
                            text={entry.response}
                            sourceCount={sources.length}
                            renderCitation={(numbers) =>
                              numbers.map((n) => {
                                const source = byIndex.get(n);
                                return source ? (
                                  <CitationChip
                                    key={n}
                                    source={source}
                                    savedDocId={savedDocId}
                                    ownedArticleId={ownedArticleId}
                                  />
                                ) : null;
                              })
                            }
                          />
                          {isWriting && <span className="pp-stream-cursor" aria-hidden="true" />}
                        </div>
                      )}

                      {entry.error && (
                        <div
                          role="alert"
                          className={`flex items-start gap-1.5 rounded-lg px-2.5 py-2 text-[11.5px] ${
                            entry.errorKind === 'quota' || entry.errorKind === 'unavailable'
                              ? 'border border-warning/35 bg-warning/10 text-foreground'
                              : 'border border-destructive/30 bg-destructive/5 text-destructive'
                          }`}
                        >
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                          <span>{entry.error}</span>
                        </div>
                      )}

                      {/* Model didn't cite inline: offer retrieved sources underneath */}
                      {!entry.streaming && !inline && sources.length > 0 && (
                        <div
                          data-testid="answer-sources"
                          className="flex flex-wrap items-center gap-1 pt-1 text-[11.5px] text-muted-foreground"
                        >
                          <span className="mr-0.5">Sources</span>
                          {sources.map((s) => (
                            <CitationChip
                              key={s.index}
                              source={s}
                              savedDocId={savedDocId}
                              ownedArticleId={ownedArticleId}
                            />
                          ))}
                        </div>
                      )}

                      {/* Related Library Papers with qualitative match pills */}
                      {entry.relatedDocuments.length > 0 && (
                        <div
                          data-testid="related-library-cards"
                          className="mt-2.5 space-y-1.5 border-t border-border/70 pt-2"
                        >
                          <p className="text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
                            Related in your library
                          </p>
                          <div className="flex flex-col gap-1.5">
                            {entry.relatedDocuments.map((doc) => {
                              const matchTier = semanticMatchTier(doc.similarity_score);
                              return (
                                <button
                                  key={`${entry.id}-rel-${doc.id}`}
                                  type="button"
                                  onClick={() => openDocumentAtPage(doc)}
                                  className="group w-full rounded-lg border border-border/80 bg-card/60 px-2.5 py-2 text-left transition-colors hover:border-primary/40 hover:bg-accent/60"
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
                                      <span
                                        className={
                                          matchTier.tier === 'strong'
                                            ? 'rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary'
                                            : matchTier.tier === 'good'
                                              ? 'rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-foreground'
                                              : 'rounded border border-border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground'
                                        }
                                      >
                                        {matchTier.label}
                                      </span>
                                      {doc.best_page != null && (
                                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
                                          p. {doc.best_page}
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  {doc.excerpt && (
                                    <p className="mt-1 line-clamp-2 pl-5 text-[11px] leading-snug text-muted-foreground">
                                      {doc.excerpt}
                                    </p>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Subtle action row: Copy & Retry */}
                      {!entry.streaming && (entry.response || entry.error) && (
                        <div
                          className={`-ml-1 flex items-center gap-1 pt-0.5 transition-opacity duration-150 ${
                            !isLatest
                              ? 'opacity-0 group-hover/answer:opacity-100 group-focus-within/answer:opacity-100 [@media(hover:none)]:opacity-100'
                              : ''
                          }`}
                        >
                          {entry.response && (
                            <button
                              type="button"
                              onClick={() => void handleCopyMarkdown(entry)}
                              aria-label="Copy answer"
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
                          )}
                          <button
                            type="button"
                            disabled={composerDisabled}
                            onClick={() => void submitQuery(entry.query, entry.quote ?? '')}
                            aria-label="Retry"
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                          >
                            <RotateCcw className="size-3" aria-hidden="true" />
                            <span>Retry</span>
                          </button>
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
      <div className="shrink-0 space-y-1.5 bg-background px-3 pt-2 pb-2.5">
        {selectionHint && (
          <p className="px-1 text-[11px] text-muted-foreground">{selectionHint}</p>
        )}

        {blockedReason ? (
          <div
            role="status"
            className="rounded-xl border border-warning/35 bg-warning/10 px-3 py-2 text-[11.5px] text-foreground"
          >
            {blockedReason}
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitQuery(input);
            }}
            className="rounded-2xl border border-input bg-card shadow-2xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/25"
          >
            {quote && (
              <div
                data-testid="quoted-selection-card"
                className="mx-2 mt-2 flex items-start gap-2 rounded-xl bg-muted py-1.5 pr-1 pl-2.5 text-xs"
              >
                <Quote className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                <p className="min-w-0 flex-1 line-clamp-2 text-[11px] leading-snug text-muted-foreground italic">
                  “{quote}”
                </p>
                <button
                  type="button"
                  onClick={() => onSetQuote(null)}
                  aria-label="Remove quoted selection"
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            )}

            <div className="px-3 pt-2.5 pb-1">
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
                placeholder={placeholderText}
                aria-label={placeholderText.replace(/…$/, '')}
                rows={1}
                disabled={composerDisabled}
                className="block max-h-28 min-h-[26px] w-full resize-none bg-transparent text-xs leading-relaxed text-foreground outline-none focus:outline-none focus-visible:outline-none placeholder:text-muted-foreground disabled:opacity-60"
              />
            </div>

            <div className="flex items-center justify-between gap-2 px-2 pb-1.5 pt-1">
              {canQuoteSelection ? (
                <button
                  type="button"
                  onClick={() => void handleQuoteSelection()}
                  disabled={composerDisabled}
                  className="inline-flex h-6 items-center gap-1 rounded-full border border-border/70 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted/70 hover:text-foreground disabled:opacity-50"
                >
                  <Quote className="size-3" aria-hidden="true" />
                  <span>Quote selection</span>
                </button>
              ) : (
                <span />
              )}

              {streaming ? (
                <button
                  type="button"
                  onClick={stopGenerating}
                  title="Stop generating"
                  aria-label="Stop generating"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-secondary text-foreground transition-colors hover:bg-accent"
                >
                  <Square className="size-3 fill-current" aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={composerDisabled || !input.trim()}
                  title="Send question"
                  aria-label="Send question"
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-45"
                >
                  <ArrowUp className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </form>
        )}

        {savedDocId === null && ownedArticleId === null && pageData && (
          <p className="text-center text-[10.5px] text-muted-foreground">
            Temporary chat · unsaved
          </p>
        )}
      </div>
    </div>
  );
}
