import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronDown,
  FileDown,
  FileText,
  Folder,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { DuplicateMatch } from '../../extract/duplicateMatch';
import { FolderPicker } from '../../shared/components/FolderPicker';
import {
  badgeForPage,
  buildMetaLine,
  openSavedItemInPaperPal,
  usePageCapture,
} from '../../shared/hooks/usePageCapture';
import type { LibraryIndex, UsageSummary, WebClip } from '../../shared/types/api';
import type { ExtractedPageData } from '../../shared/types/messages';
import type { FolderOption } from '../hooks/useLibraryIndex';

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
  libraryIndex?: LibraryIndex | null;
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
  libraryIndex,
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
  const [folderPickerOpen, setFolderPickerOpen] = useState(false);
  const lastSaveTriggerRef = useRef(saveTriggerSeq);
  const pageIdentity = `${tabId ?? 'none'}::${pageData?.url || tabUrl}`;

  useEffect(() => {
    setFolderPickerOpen(false);
  }, [pageIdentity]);

  const {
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
  } = usePageCapture({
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
  });

  // Allow external trigger (AskTab "Import PDF" or legacy save_page intent)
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

  const isSaved = Boolean(effectiveSaved) && capture.phase !== 'error';
  const badge = badgeForPage(pageData?.pageKind, restricted, isPaperPalPage, isSaved);
  const displayTitle = isPaperPalPage
    ? 'You’re in PaperPal'
    : pageData?.title || tabTitle || (restricted ? 'Browser page' : 'Loading page…');
  const metaLine = buildMetaLine(pageData, tabUrl);

  const activeFolderId = effectiveSaved ? effectiveSaved.folder : selectedFolderId;
  const activeFolderName =
    activeFolderId != null ? folderNameById.get(activeFolderId) : undefined;
  const folderButtonLabel = activeFolderName || 'My Library';

  const primaryCtaLabel =
    pageData?.pageKind === 'direct_pdf'
      ? 'Import PDF'
      : isPdfCapture
        ? 'Save PDF'
        : 'Save article';

  const canChooseFolder = !effectiveSaved || effectiveSaved.canMove;

  return (
    <section
      aria-label="Current page"
      className="shrink-0 border-b border-border bg-card/50 px-3 py-1.5"
    >
      {/* Compact Row 1: page badge + single-line truncated title */}
      <div className="flex items-center gap-1.5">
        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${badge.className}`}
        >
          {isSaved && <Check className="size-2.5" aria-hidden="true" />}
          {badge.label}
        </span>

        {loading && !pageData ? (
          <div className="pp-shimmer h-3.5 flex-1 rounded" aria-label="Reading page metadata" />
        ) : (
          <h2
            className="min-w-0 flex-1 truncate text-[12.5px] font-semibold leading-snug text-foreground"
            title={metaLine ? `${displayTitle} — ${metaLine}` : displayTitle}
          >
            {displayTitle}
          </h2>
        )}
      </div>

      {/* Restricted / PaperPal page compact notice */}
      {restricted && (
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
          {isPaperPalPage
            ? 'Open any paper or article tab to capture or cite it. Search your library below.'
            : 'Browser system pages can’t be captured. Search your library below.'}
        </p>
      )}

      {/* Extraction error (non-restricted) */}
      {!restricted && extractError && !loading && (
        <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1 text-[11px] text-destructive">
          <span className="flex min-w-0 items-center gap-1.5">
            <AlertCircle className="size-3 shrink-0" aria-hidden="true" />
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

      {/* Compact Row 2: collapsible folder trigger + meta + primary CTA */}
      {!restricted && pageData && (
        <div className="mt-1.5 flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {canChooseFolder ? (
              <button
                type="button"
                onClick={() => setFolderPickerOpen((prev) => !prev)}
                aria-expanded={folderPickerOpen}
                aria-label={effectiveSaved ? `Folder: ${folderButtonLabel}` : `Save to folder: ${folderButtonLabel}`}
                title={effectiveSaved ? 'Change folder' : 'Choose folder or create new'}
                className={`inline-flex h-6 max-w-[150px] shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] transition-colors ${
                  folderPickerOpen
                    ? 'border-primary/40 bg-primary/8 text-foreground'
                    : 'border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <Folder className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{folderButtonLabel}</span>
                <ChevronDown
                  className={`size-2.5 shrink-0 transition-transform ${folderPickerOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            ) : (
              <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
                <Folder className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{activeFolderName || 'Shared with me'}</span>
              </span>
            )}

            {metaLine && (
              <span
                className="min-w-0 truncate text-[10.5px] text-muted-foreground"
                title={metaLine}
              >
                {metaLine}
              </span>
            )}
          </div>

          {effectiveSaved && capture.phase !== 'saving' && capture.phase !== 'processing' ? (
            <button
              type="button"
              onClick={() => openSavedItemInPaperPal(effectiveSaved.kind, effectiveSaved.id)}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <span>Open in PaperPal</span>
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={
                capture.phase === 'saving' ||
                capture.phase === 'processing' ||
                Boolean(blockedReason)
              }
              title={blockedReason || undefined}
              className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md bg-primary px-2 text-[11px] font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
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
          )}
        </div>
      )}

      {/* Collapsible inline FolderPicker (supports + New folder & post-save move) */}
      {!restricted && pageData && canChooseFolder && folderPickerOpen && (
        <div className="mt-1.5">
          <FolderPicker
            folderOptions={folderOptions}
            value={activeFolderId}
            onChange={(folderId) => {
              if (effectiveSaved) {
                void moveSavedItem(folderId);
              } else {
                onFolderChange(folderId);
              }
            }}
            onFolderCreated={async () => {
              await onRefreshLibraryAndUsage();
            }}
            disabled={capture.phase === 'saving'}
            busy={moving}
            ariaLabel={effectiveSaved ? 'Move to folder' : 'Save to folder'}
          />
        </div>
      )}

      {/* Inline unshare confirmation */}
      {pendingUnshare && (
        <div
          role="alert"
          className="mt-1.5 space-y-1.5 rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-[11px] text-foreground"
        >
          <p className="leading-snug">{pendingUnshare.message}</p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void confirmUnshareMove()}
              disabled={moving}
              className="inline-flex h-6 items-center rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              Move &amp; unshare
            </button>
            <button
              type="button"
              onClick={cancelUnshareMove}
              disabled={moving}
              className="inline-flex h-6 items-center rounded border border-border bg-background px-2 text-[11px] font-medium text-foreground hover:bg-accent"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {moveError && (
        <p role="alert" className="mt-1 text-[11px] text-destructive">
          {moveError}
        </p>
      )}

      {/* Quota/pause block notice */}
      {!restricted && pageData && !effectiveSaved && blockedReason && (
        <p className="mt-1 text-[11px] text-muted-foreground">{blockedReason}</p>
      )}

      {/* OA attribution note */}
      {capture.oaSource && capture.phase !== 'error' && (
        <p
          role="status"
          className="mt-1.5 flex items-center gap-1 text-[11px] font-medium text-success"
        >
          <Check className="size-3 shrink-0" aria-hidden="true" />
          <span className="truncate">Saved Open Access copy from {capture.oaSource}</span>
        </p>
      )}

      {/* Live upload / processing status row */}
      {(capture.phase === 'saving' || capture.phase === 'processing') && (
        <div
          role="status"
          className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 px-2 py-1 text-[11px] text-muted-foreground"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <Loader2 className="size-3 shrink-0 animate-spin text-primary" aria-hidden="true" />
            <span className="truncate">{capture.statusText}</span>
          </span>
          {capture.openable && capture.id !== null && capture.kind !== null && (
            <button
              type="button"
              onClick={() => openSavedItemInPaperPal(capture.kind!, capture.id!)}
              className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary hover:underline"
            >
              <span>Open</span>
              <ArrowUpRight className="size-3" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Capture error & paywall recovery */}
      {capture.phase === 'error' && capture.errorText && (
        <div
          role="alert"
          className="mt-1.5 space-y-1.5 rounded-md border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-[11px] text-destructive"
        >
          <div className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
            <span className="leading-snug">{capture.errorText}</span>
          </div>
          {capture.errorCode === 'not_pdf' && (
            <div className="flex flex-wrap items-center gap-2">
              {canSaveAsArticle && !articleBlockedReason && (
                <button
                  type="button"
                  onClick={() => void handleSaveAsArticle()}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-border bg-background px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
                >
                  <FileText className="size-3" aria-hidden="true" />
                  <span>Save page as Article</span>
                </button>
              )}
              {pageData?.pdfUrl && (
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
        </div>
      )}
    </section>
  );
}
