import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  FileDown,
  Folder,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { DuplicateMatch } from '../../extract/duplicateMatch';
import { libraryApi } from '../../shared/api/client';
import { isDocumentOpenable, pollDocumentProcessing } from '../../shared/api/pdfUpload';
import { WEB_URL } from '../../shared/config';
import {
  isWebClipProcessing,
  type ClipFromWebResponse,
  type UploadedDocumentResponse,
  type UsageSummary,
  type WebClip,
} from '../../shared/types/api';
import type { ExtractedPageData, MessageResponse, PageKind } from '../../shared/types/messages';
import type { FolderOption } from '../hooks/useLibraryIndex';
import { getSaveBlockedReason } from '../hooks/useUsage';

interface ContextCaptureStripProps {
  tabId: number | null;
  pageData: ExtractedPageData | null;
  tabTitle: string;
  tabUrl: string;
  loading: boolean;
  restricted: boolean;
  isPaperPalPage?: boolean;
  extractError: string | null;
  duplicate: DuplicateMatch | null;
  folderOptions: FolderOption[];
  folderNameById: Map<number, string>;
  selectedFolderId: number | null;
  onFolderChange: (folderId: number | null) => void;
  usage: UsageSummary | null;
  saveTriggerSeq: number;
  onSavedDocument?: (docId: number) => void;
  onSavedArticle?: (clip: WebClip) => void;
  onRefreshTab: () => void;
  onRefreshLibraryAndUsage: () => Promise<void>;
}

type CapturePhase = 'idle' | 'saving' | 'processing' | 'done' | 'error';

interface CaptureState {
  phase: CapturePhase;
  kind: 'document' | 'article' | null;
  id: number | null;
  statusText: string;
  openable: boolean;
  errorText: string | null;
  errorCode?: string;
}

const INITIAL_CAPTURE: CaptureState = {
  phase: 'idle',
  kind: null,
  id: null,
  statusText: '',
  openable: false,
  errorText: null,
};

function badgeForPage(
  pageKind: PageKind | undefined,
  restricted: boolean,
  isPaperPalPage: boolean,
  isSaved: boolean
): { label: string; className: string } {
  if (isPaperPalPage) {
    return {
      label: 'PaperPal',
      className: 'bg-primary/10 text-primary border-primary/20',
    };
  }
  if (restricted || pageKind === 'restricted') {
    return {
      label: 'Unsupported page',
      className: 'bg-muted text-muted-foreground border-border',
    };
  }
  if (isSaved) {
    return {
      label: 'In Library',
      className: 'bg-success/12 text-success border-success/25',
    };
  }
  switch (pageKind) {
    case 'academic_paper':
      return {
        label: 'Paper PDF',
        className: 'bg-primary/10 text-primary border-primary/20',
      };
    case 'direct_pdf':
      return {
        label: 'Open PDF',
        className: 'bg-primary/10 text-primary border-primary/20',
      };
    case 'article':
      return {
        label: 'Article',
        className: 'bg-secondary text-foreground border-border',
      };
    default:
      return {
        label: 'Web Page',
        className: 'bg-muted text-muted-foreground border-border',
      };
  }
}

function documentStatusLabel(status: string): string {
  switch (status) {
    case 'pending':
      return 'Queued for processing…';
    case 'extracting':
      return 'Extracting text…';
    case 'ocr':
      return 'Running OCR…';
    case 'metadata':
      return 'Extracting metadata…';
    case 'summarizing':
      return 'Generating summary…';
    case 'embeddings':
    case 'terms':
      return 'Indexing for search…';
    case 'completed':
      return 'Saved to library';
    case 'failed':
      return 'Processing failed';
    default:
      return 'Processing PDF…';
  }
}

function articleStatusLabel(status: string): string {
  switch (status) {
    case 'pending':
      return 'Queued for indexing…';
    case 'summarizing':
      return 'Generating summary…';
    case 'embeddings':
      return 'Indexing article…';
    case 'completed':
      return 'Saved to library';
    case 'failed':
      return 'Article saved (AI summary failed)';
    default:
      return 'Indexing article…';
  }
}

function buildMetaLine(pageData: ExtractedPageData | null, tabUrl: string): string {
  if (!pageData) {
    try {
      return tabUrl ? new URL(tabUrl).hostname.replace(/^www\./i, '') : '';
    } catch {
      return '';
    }
  }

  const domain = (pageData.metadata.domain || '').replace(/^www\./i, '');
  const parts: string[] = [];

  if (pageData.pageKind === 'academic_paper' || pageData.pageKind === 'direct_pdf') {
    if (domain) parts.push(domain);
    if (pageData.academic?.arxivId) {
      parts.push(pageData.academic.arxivId);
    } else if (pageData.academic?.doi) {
      parts.push(pageData.academic.doi);
    } else if (pageData.academic?.journal) {
      parts.push(
        pageData.academic.publicationYear
          ? `${pageData.academic.journal} (${pageData.academic.publicationYear})`
          : pageData.academic.journal
      );
    } else if (pageData.academic?.publicationYear) {
      parts.push(String(pageData.academic.publicationYear));
    }
  } else {
    const source = pageData.metadata.siteName || domain;
    if (source) parts.push(source);
    if (pageData.readingTimeMinutes > 0) {
      parts.push(`${pageData.readingTimeMinutes} min read`);
    }
  }

  return parts.join(' · ');
}

export function ContextCaptureStrip({
  tabId,
  pageData,
  tabTitle,
  tabUrl,
  loading,
  restricted,
  isPaperPalPage = false,
  extractError,
  duplicate,
  folderOptions,
  folderNameById,
  selectedFolderId,
  onFolderChange,
  usage,
  saveTriggerSeq,
  onSavedDocument,
  onSavedArticle,
  onRefreshTab,
  onRefreshLibraryAndUsage,
}: ContextCaptureStripProps) {
  const [capture, setCapture] = useState<CaptureState>(INITIAL_CAPTURE);
  const pollAbortRef = useRef<AbortController | null>(null);
  const lastSaveTriggerRef = useRef(saveTriggerSeq);

  const pageIdentity = `${tabId ?? 'none'}::${pageData?.url || tabUrl}`;

  // Reset local capture status and stop active polling when navigating to a different page
  useEffect(() => {
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    setCapture(INITIAL_CAPTURE);
  }, [pageIdentity]);

  useEffect(() => {
    return () => {
      pollAbortRef.current?.abort();
    };
  }, []);

  const isPdfCapture =
    Boolean(pageData?.pdfUrl) &&
    (pageData?.pageKind === 'academic_paper' || pageData?.pageKind === 'direct_pdf');

  const blockedReason = getSaveBlockedReason(usage, isPdfCapture ? 'pdf' : 'article');

  const pollArticleStatus = useCallback(
    async (clipId: number, signal: AbortSignal) => {
      for (let attempt = 0; attempt < 30; attempt += 1) {
        if (signal.aborted) return;
        try {
          const clip = await libraryApi.getWebClip(clipId);
          if (signal.aborted) return;
          onSavedArticle?.(clip);

          if (!isWebClipProcessing(clip)) {
            setCapture({
              phase: 'done',
              kind: 'article',
              id: clip.id,
              statusText: articleStatusLabel(clip.processing_status),
              openable: true,
              errorText: null,
            });
            void onRefreshLibraryAndUsage();
            return;
          }

          setCapture((prev) => ({
            ...prev,
            phase: 'processing',
            statusText: articleStatusLabel(clip.processing_status),
            openable: true,
          }));
        } catch {
          // Transient polling error — keep retrying
        }

        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
            return;
          }
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          }, 2500);
          const onAbort = () => {
            clearTimeout(timer);
            resolve();
          };
          signal.addEventListener('abort', onAbort, { once: true });
        });
      }
    },
    [onRefreshLibraryAndUsage, onSavedArticle]
  );

  const handleSave = useCallback(async () => {
    if (!pageData || restricted || capture.phase === 'saving' || blockedReason) return;

    pollAbortRef.current?.abort();
    const ac = new AbortController();
    pollAbortRef.current = ac;

    if (isPdfCapture && pageData.pdfUrl) {
      setCapture({
        phase: 'saving',
        kind: 'document',
        id: null,
        statusText:
          pageData.pageKind === 'direct_pdf' ? 'Importing PDF…' : 'Downloading & saving PDF…',
        openable: false,
        errorText: null,
      });

      try {
        const response = (await chrome.runtime.sendMessage({
          action: 'savePdf',
          data: {
            pdfUrl: pageData.pdfUrl,
            title: pageData.title,
            pageUrl: pageData.canonicalUrl || pageData.url,
            folderId: selectedFolderId,
            author: pageData.metadata.author,
            academic: pageData.academic,
            tabId: tabId ?? undefined,
          },
        })) as MessageResponse<UploadedDocumentResponse> | undefined;

        if (ac.signal.aborted) return;

        if (!response?.success || !response.data) {
          setCapture({
            phase: 'error',
            kind: 'document',
            id: null,
            statusText: '',
            openable: false,
            errorText:
              response && !response.success ? response.error : 'Could not save PDF to PaperPal.',
            errorCode: response && !response.success ? response.code : undefined,
          });
          return;
        }

        const doc = response.data;
        onSavedDocument?.(doc.id);
        void onRefreshLibraryAndUsage();

        const initialOpenable = isDocumentOpenable(doc.processing_status);
        const alreadyDone = doc.processing_status === 'completed';

        setCapture({
          phase: alreadyDone ? 'done' : 'processing',
          kind: 'document',
          id: doc.id,
          statusText: documentStatusLabel(doc.processing_status),
          openable: initialOpenable,
          errorText: null,
        });

        if (!alreadyDone) {
          const finalStatus = await pollDocumentProcessing(doc.id, {
            signal: ac.signal,
            onStatus: (entry) => {
              if (ac.signal.aborted) return;
              if (entry.processing_status === 'failed') {
                setCapture({
                  phase: 'error',
                  kind: 'document',
                  id: doc.id,
                  statusText: '',
                  openable: false,
                  errorText: entry.processing_error || 'PDF processing failed.',
                });
                return;
              }
              setCapture({
                phase: entry.processing_status === 'completed' ? 'done' : 'processing',
                kind: 'document',
                id: doc.id,
                statusText: documentStatusLabel(entry.processing_status),
                openable: isDocumentOpenable(entry.processing_status),
                errorText: null,
              });
            },
          });

          if (!ac.signal.aborted && finalStatus?.processing_status === 'completed') {
            void onRefreshLibraryAndUsage();
          }
        }
      } catch (err) {
        if (ac.signal.aborted) return;
        setCapture({
          phase: 'error',
          kind: 'document',
          id: null,
          statusText: '',
          openable: false,
          errorText: err instanceof Error ? err.message : 'Failed to save PDF.',
        });
      }
      return;
    }

    // Save Article (WebClip)
    setCapture({
      phase: 'saving',
      kind: 'article',
      id: null,
      statusText: 'Saving article…',
      openable: false,
      errorText: null,
    });

    try {
      const response = (await chrome.runtime.sendMessage({
        action: 'saveArticle',
        tabId: tabId ?? undefined,
        data: {
          url: pageData.url,
          title: pageData.title,
          content: pageData.content,
          content_markdown: pageData.contentMarkdown || undefined,
          site_name: pageData.metadata.siteName,
          published_date: pageData.metadata.publishedDate,
          excerpt: pageData.excerpt || undefined,
          folder: selectedFolderId,
          metadata: {
            author: pageData.metadata.author,
            description: pageData.metadata.description,
            domain: pageData.metadata.domain,
          },
        },
      })) as MessageResponse<ClipFromWebResponse> | undefined;

      if (ac.signal.aborted) return;

      if (!response?.success || !response.data) {
        setCapture({
          phase: 'error',
          kind: 'article',
          id: null,
          statusText: '',
          openable: false,
          errorText:
            response && !response.success ? response.error : 'Could not save article to PaperPal.',
          errorCode: response && !response.success ? response.code : undefined,
        });
        return;
      }

      const saved = response.data;
      void onRefreshLibraryAndUsage();

      const done = saved.processing_status === 'completed' || saved.processing_status === 'failed';
      setCapture({
        phase: done ? 'done' : 'processing',
        kind: 'article',
        id: saved.id,
        statusText: articleStatusLabel(saved.processing_status),
        openable: true,
        errorText: null,
      });

      // Fetch full clip details immediately so Ask tab can show summary / switch to persisted chat
      try {
        const fullClip = await libraryApi.getWebClip(saved.id);
        if (!ac.signal.aborted) {
          onSavedArticle?.(fullClip);
          if (isWebClipProcessing(fullClip)) {
            void pollArticleStatus(saved.id, ac.signal);
          } else {
            setCapture({
              phase: 'done',
              kind: 'article',
              id: fullClip.id,
              statusText: articleStatusLabel(fullClip.processing_status),
              openable: true,
              errorText: null,
            });
          }
        }
      } catch {
        if (!ac.signal.aborted && !done) {
          void pollArticleStatus(saved.id, ac.signal);
        }
      }
    } catch (err) {
      if (ac.signal.aborted) return;
      setCapture({
        phase: 'error',
        kind: 'article',
        id: null,
        statusText: '',
        openable: false,
        errorText: err instanceof Error ? err.message : 'Failed to save article.',
      });
    }
  }, [
    blockedReason,
    capture.phase,
    isPdfCapture,
    onRefreshLibraryAndUsage,
    onSavedArticle,
    onSavedDocument,
    pageData,
    pollArticleStatus,
    restricted,
    selectedFolderId,
    tabId,
  ]);

  // Allow external trigger (context menu "Save to PaperPal" or AskTab "Import PDF")
  useEffect(() => {
    if (saveTriggerSeq <= lastSaveTriggerRef.current) return;
    if (loading) return;
    if (restricted || duplicate || extractError || !pageData) {
      lastSaveTriggerRef.current = saveTriggerSeq;
      return;
    }
    if (capture.phase === 'idle') {
      lastSaveTriggerRef.current = saveTriggerSeq;
      void handleSave();
    }
  }, [
    capture.phase,
    duplicate,
    extractError,
    handleSave,
    loading,
    pageData,
    restricted,
    saveTriggerSeq,
  ]);

  const effectiveSaved =
    capture.id !== null && capture.kind !== null
      ? { kind: capture.kind, id: capture.id, folder: selectedFolderId }
      : duplicate
        ? { kind: duplicate.kind, id: duplicate.id, folder: duplicate.folder }
        : null;

  const isSaved = Boolean(effectiveSaved) && capture.phase !== 'error';
  const badge = badgeForPage(pageData?.pageKind, restricted, isPaperPalPage, isSaved);
  const displayTitle = isPaperPalPage
    ? 'You’re in PaperPal'
    : pageData?.title || tabTitle || (restricted ? 'Browser page' : 'Loading page…');
  const metaLine = buildMetaLine(pageData, tabUrl);
  const savedFolderName =
    effectiveSaved?.folder != null ? folderNameById.get(effectiveSaved.folder) : undefined;

  const openSavedItem = (kind: 'document' | 'article', id: number) => {
    const path = kind === 'document' ? `/doc/${id}` : `/article/${id}`;
    void chrome.tabs.create({ url: `${WEB_URL}${path}` });
  };

  const primaryCtaLabel =
    pageData?.pageKind === 'direct_pdf'
      ? 'Import PDF'
      : isPdfCapture
        ? 'Save PDF'
        : 'Save article';

  return (
    <section
      aria-label="Current page"
      className="shrink-0 border-b border-border bg-card/50 px-3.5 py-2.5"
    >
      {/* Top row: page badge + metadata line */}
      <div className="mb-1 flex items-center justify-between gap-2">
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-none ${badge.className}`}
        >
          {isSaved && <Check className="size-2.5" aria-hidden="true" />}
          {badge.label}
        </span>

        {metaLine && !restricted && (
          <span className="min-w-0 truncate text-[11px] text-muted-foreground" title={metaLine}>
            {metaLine}
          </span>
        )}
      </div>

      {/* Title */}
      {loading && !pageData ? (
        <div className="my-1.5 space-y-1.5" aria-label="Reading page metadata">
          <div className="pp-shimmer h-3.5 w-4/5 rounded" />
          <div className="pp-shimmer h-3 w-2/5 rounded" />
        </div>
      ) : (
        <h2
          className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground"
          title={displayTitle}
        >
          {displayTitle}
        </h2>
      )}

      {/* Restricted / PaperPal page notice */}
      {restricted && (
        <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
          {isPaperPalPage
            ? 'Open any paper or article tab on the web to capture or cite it here. You can still search your library below.'
            : 'Browser system pages can’t be captured or read. You can still search your library below.'}
        </p>
      )}

      {/* Extraction error (non-restricted) */}
      {!restricted && extractError && !loading && (
        <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11.5px] text-destructive">
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{extractError}</span>
          </span>
          <button
            type="button"
            onClick={onRefreshTab}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
          >
            <RefreshCw className="size-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Capture controls (folder picker + CTA) */}
      {!restricted && pageData && (
        <div className="mt-2 flex items-center gap-1.5">
          {effectiveSaved && capture.phase !== 'saving' && capture.phase !== 'processing' ? (
            <>
              <div className="flex min-w-0 flex-1 items-center gap-1 text-[11.5px] text-muted-foreground">
                <Folder className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  {savedFolderName ? savedFolderName : 'My Library'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openSavedItem(effectiveSaved.kind, effectiveSaved.id)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
              >
                <span>Open in PaperPal</span>
                <ArrowUpRight className="size-3" aria-hidden="true" />
              </button>
            </>
          ) : (
            <>
              <div className="relative min-w-0 flex-1">
                <select
                  aria-label="Save to folder"
                  value={selectedFolderId === null ? '' : String(selectedFolderId)}
                  onChange={(e) => {
                    const raw = e.target.value;
                    onFolderChange(raw ? Number.parseInt(raw, 10) : null);
                  }}
                  disabled={capture.phase === 'saving' || capture.phase === 'processing'}
                  className="h-7 w-full truncate rounded-md border border-input bg-background px-2 text-[11.5px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  <option value="">My Library (Root)</option>
                  {folderOptions.map((folder) => (
                    <option key={folder.id} value={String(folder.id)} title={folder.pathLabel}>
                      {folder.label}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={
                  capture.phase === 'saving' ||
                  capture.phase === 'processing' ||
                  Boolean(blockedReason)
                }
                title={blockedReason || undefined}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-primary px-2.5 text-[11.5px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {capture.phase === 'saving' ? (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                ) : isPdfCapture ? (
                  <FileDown className="size-3" aria-hidden="true" />
                ) : (
                  <BookmarkPlus className="size-3" aria-hidden="true" />
                )}
                <span>{primaryCtaLabel}</span>
              </button>
            </>
          )}
        </div>
      )}

      {/* Quota/pause block notice */}
      {!restricted && pageData && !effectiveSaved && blockedReason && (
        <p className="mt-1.5 text-[11px] text-muted-foreground">{blockedReason}</p>
      )}

      {/* Live upload / processing status row */}
      {(capture.phase === 'saving' || capture.phase === 'processing') && (
        <div
          role="status"
          className="mt-2 flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden="true" />
            <span className="truncate">{capture.statusText}</span>
          </span>
          {capture.openable && capture.id !== null && capture.kind !== null && (
            <button
              type="button"
              onClick={() => openSavedItem(capture.kind!, capture.id!)}
              className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary hover:underline"
            >
              <span>Open</span>
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Capture error */}
      {capture.phase === 'error' && capture.errorText && (
        <div
          role="alert"
          className="mt-2 space-y-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11.5px] text-destructive"
        >
          <div className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span className="leading-snug">{capture.errorText}</span>
          </div>
          {capture.errorCode === 'not_pdf' && pageData?.pdfUrl && (
            <button
              type="button"
              onClick={() => void chrome.tabs.create({ url: pageData.pdfUrl! })}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
            >
              <span>Open PDF tab</span>
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </section>
  );
}
