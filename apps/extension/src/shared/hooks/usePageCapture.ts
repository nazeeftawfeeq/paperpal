import { useCallback, useEffect, useRef, useState } from 'react';
import type { DuplicateMatch } from '../../extract/duplicateMatch';
import { libraryApi } from '../api/client';
import { isDocumentOpenable, pollDocumentProcessing } from '../api/pdfUpload';
import { WEB_URL } from '../config';
import {
  isWebClipProcessing,
  type ClipFromWebResponse,
  type LibraryIndex,
  type UploadedDocumentResponse,
  type UsageSummary,
  type WebClip,
} from '../types/api';
import type { ExtractedPageData, MessageResponse, PageKind } from '../types/messages';
import { getSaveBlockedReason } from '../../sidepanel/hooks/useUsage';

export type CapturePhase = 'idle' | 'saving' | 'processing' | 'done' | 'error';

export interface CaptureState {
  phase: CapturePhase;
  kind: 'document' | 'article' | null;
  id: number | null;
  statusText: string;
  openable: boolean;
  oaSource?: string;
  errorText: string | null;
  errorCode?: string;
  oaChecked?: boolean;
}

export interface PendingUnshareConfirm {
  kind: 'document' | 'article';
  id: number;
  targetFolderId: number | null;
  message: string;
}

export interface EffectiveSavedItem {
  kind: 'document' | 'article';
  id: number;
  folder: number | null;
  canMove: boolean;
}

const INITIAL_CAPTURE: CaptureState = {
  phase: 'idle',
  kind: null,
  id: null,
  statusText: '',
  openable: false,
  errorText: null,
};

export function badgeForPage(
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

export function documentStatusLabel(status: string): string {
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

export function articleStatusLabel(status: string): string {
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

export function buildMetaLine(pageData: ExtractedPageData | null, tabUrl: string): string {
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

export function openSavedItemInPaperPal(kind: 'document' | 'article', id: number): void {
  const path = kind === 'document' ? `/doc/${id}` : `/article/${id}`;
  void chrome.tabs.create({ url: `${WEB_URL}${path}` });
}

function isDuplicateOwned(
  duplicate: DuplicateMatch,
  libraryIndex: LibraryIndex | null | undefined
): boolean {
  if (!libraryIndex) return true;
  if (duplicate.kind === 'document') {
    const match = libraryIndex.documents.find((d) => d.id === duplicate.id);
    return match ? match.my_role === 'owner' : true;
  }
  const match = libraryIndex.web_clips.find((c) => c.id === duplicate.id);
  return match ? match.my_role === 'owner' : true;
}

export interface UsePageCaptureOptions {
  tabId: number | null;
  pageData: ExtractedPageData | null;
  tabUrl: string;
  restricted: boolean;
  duplicate: DuplicateMatch | null;
  libraryIndex?: LibraryIndex | null;
  selectedFolderId: number | null;
  onFolderChange: (folderId: number | null) => void;
  usage: UsageSummary | null;
  onSavedDocument?: (docId: number) => void;
  onSavedArticle?: (clip: WebClip) => void;
  onRefreshLibraryAndUsage: () => Promise<void>;
}

export function usePageCapture({
  tabId,
  pageData,
  tabUrl,
  restricted,
  duplicate,
  libraryIndex,
  selectedFolderId,
  onFolderChange,
  usage,
  onSavedDocument,
  onSavedArticle,
  onRefreshLibraryAndUsage,
}: UsePageCaptureOptions) {
  const [capture, setCapture] = useState<CaptureState>(INITIAL_CAPTURE);
  const [savedFolderOverride, setSavedFolderOverride] = useState<number | null | undefined>(
    undefined
  );
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [pendingUnshare, setPendingUnshare] = useState<PendingUnshareConfirm | null>(null);

  const pollAbortRef = useRef<AbortController | null>(null);
  const pageIdentity = `${tabId ?? 'none'}::${pageData?.url || tabUrl}`;

  // Reset local capture/move state and stop active polling when navigating to a different page
  useEffect(() => {
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
    setCapture(INITIAL_CAPTURE);
    setSavedFolderOverride(undefined);
    setMoving(false);
    setMoveError(null);
    setPendingUnshare(null);
  }, [pageIdentity]);

  useEffect(() => {
    return () => {
      pollAbortRef.current?.abort();
    };
  }, []);

  const isPdfCapture =
    Boolean(pageData?.pdfUrl) &&
    (pageData?.pageKind === 'academic_paper' || pageData?.pageKind === 'direct_pdf');

  const canSaveAsArticle = Boolean(pageData && pageData.content.trim().length >= 80);

  const blockedReason = getSaveBlockedReason(usage, isPdfCapture ? 'pdf' : 'article');
  const articleBlockedReason = getSaveBlockedReason(usage, 'article');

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

  const saveArticleInternal = useCallback(
    async (ac: AbortController) => {
      if (!pageData || restricted || articleBlockedReason) return;

      setMoveError(null);
      setPendingUnshare(null);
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
              response && !response.success
                ? response.error
                : 'Could not save article to PaperPal.',
            errorCode: response && !response.success ? response.code : undefined,
          });
          return;
        }

        const saved = response.data;
        setSavedFolderOverride(saved.folder ?? selectedFolderId ?? null);
        void onRefreshLibraryAndUsage();

        const done =
          saved.processing_status === 'completed' || saved.processing_status === 'failed';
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
    },
    [
      articleBlockedReason,
      onRefreshLibraryAndUsage,
      onSavedArticle,
      pageData,
      pollArticleStatus,
      restricted,
      selectedFolderId,
      tabId,
    ]
  );

  const handleSave = useCallback(async () => {
    if (!pageData || restricted || capture.phase === 'saving' || blockedReason) return;

    pollAbortRef.current?.abort();
    const ac = new AbortController();
    pollAbortRef.current = ac;

    if (isPdfCapture && pageData.pdfUrl) {
      setMoveError(null);
      setPendingUnshare(null);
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
            oaChecked: response && !response.success ? response.oaChecked : undefined,
          });
          return;
        }

        const doc = response.data;
        const oaSource = doc.oa_source;
        setSavedFolderOverride(doc.folder ?? selectedFolderId ?? null);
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
          oaSource,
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
                  oaSource,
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
                oaSource,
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

    await saveArticleInternal(ac);
  }, [
    blockedReason,
    capture.phase,
    isPdfCapture,
    onRefreshLibraryAndUsage,
    onSavedDocument,
    pageData,
    restricted,
    saveArticleInternal,
    selectedFolderId,
    tabId,
  ]);

  const handleSaveAsArticle = useCallback(async () => {
    if (!pageData || restricted || !canSaveAsArticle || capture.phase === 'saving') return;
    pollAbortRef.current?.abort();
    const ac = new AbortController();
    pollAbortRef.current = ac;
    await saveArticleInternal(ac);
  }, [canSaveAsArticle, capture.phase, pageData, restricted, saveArticleInternal]);

  const effectiveSaved: EffectiveSavedItem | null =
    capture.id !== null && capture.kind !== null
      ? {
          kind: capture.kind,
          id: capture.id,
          folder: savedFolderOverride !== undefined ? savedFolderOverride : selectedFolderId,
          canMove: true,
        }
      : duplicate
        ? {
            kind: duplicate.kind,
            id: duplicate.id,
            folder: savedFolderOverride !== undefined ? savedFolderOverride : duplicate.folder,
            canMove: isDuplicateOwned(duplicate, libraryIndex),
          }
        : null;

  const moveSavedItem = useCallback(
    async (targetFolderId: number | null, confirmUnshare = false) => {
      if (!effectiveSaved || !effectiveSaved.canMove || moving) return;
      if (effectiveSaved.folder === targetFolderId && !confirmUnshare) return;

      setMoving(true);
      setMoveError(null);
      try {
        const response = (await chrome.runtime.sendMessage({
          action: 'moveItem',
          kind: effectiveSaved.kind,
          id: effectiveSaved.id,
          folderId: targetFolderId,
          confirmUnshare,
        })) as MessageResponse<{ folder: number | null }> | undefined;

        if (!response?.success) {
          if (response && !response.success && response.code === 'requires_confirmation') {
            setPendingUnshare({
              kind: effectiveSaved.kind,
              id: effectiveSaved.id,
              targetFolderId,
              message:
                response.error ||
                'Moving this item out of its shared folder will remove existing shares.',
            });
            return;
          }
          setMoveError(
            response && !response.success ? response.error : 'Could not move item to that folder.'
          );
          return;
        }

        setPendingUnshare(null);
        setSavedFolderOverride(targetFolderId);
        onFolderChange(targetFolderId);
        void onRefreshLibraryAndUsage();
      } catch (err) {
        setMoveError(err instanceof Error ? err.message : 'Could not move item.');
      } finally {
        setMoving(false);
      }
    },
    [effectiveSaved, moving, onFolderChange, onRefreshLibraryAndUsage]
  );

  const confirmUnshareMove = useCallback(async () => {
    if (!pendingUnshare) return;
    await moveSavedItem(pendingUnshare.targetFolderId, true);
  }, [moveSavedItem, pendingUnshare]);

  const cancelUnshareMove = useCallback(() => {
    setPendingUnshare(null);
    setMoveError(null);
  }, []);

  return {
    capture,
    isPdfCapture,
    canSaveAsArticle,
    blockedReason,
    articleBlockedReason,
    effectiveSaved,
    moving,
    moveError,
    pendingUnshare,
    handleSave,
    handleSaveAsArticle,
    moveSavedItem,
    confirmUnshareMove,
    cancelUnshareMove,
  };
}
