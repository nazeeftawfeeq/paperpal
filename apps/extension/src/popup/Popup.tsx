import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  BookmarkPlus,
  BookOpen,
  Check,
  ChevronRight,
  FileDown,
  FileText,
  Folder,
  Loader2,
  MessageSquare,
  Monitor,
  Moon,
  PanelRight,
  Quote,
  RefreshCw,
  Search,
  Settings,
  Sun,
} from 'lucide-react';
import { formatCitation } from '../extract/citations';
import { storage, STORAGE_KEYS } from '../shared/api/client';
import { FolderPicker } from '../shared/components/FolderPicker';
import { WEB_URL } from '../shared/config';
import {
  badgeForPage,
  buildMetaLine,
  openSavedItemInPaperPal,
  usePageCapture,
} from '../shared/hooks/usePageCapture';
import {
  loadThemePreference,
  saveThemePreference,
  THEME_STORAGE_KEY,
  type ThemePreference,
} from '../shared/theme';
import type { InPagePillMode, User } from '../shared/types/api';
import type {
  AuthStatusData,
  ExtractedPageData,
  MessageResponse,
  PendingSidePanelIntent,
} from '../shared/types/messages';
import { ConnectView } from '../sidepanel/components/ConnectView';
import { useActiveTabContext } from '../sidepanel/hooks/useActiveTabContext';
import { useLibraryIndex } from '../sidepanel/hooks/useLibraryIndex';
import { formatQuotaSummary, useUsage } from '../sidepanel/hooks/useUsage';

const NEXT_THEME: Record<ThemePreference, ThemePreference> = {
  system: 'light',
  light: 'dark',
  dark: 'system',
};

const THEME_LABEL: Record<ThemePreference, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
};

const PILL_MODES: ReadonlyArray<{ value: InPagePillMode; label: string }> = [
  { value: 'academic_only', label: 'Academic papers only' },
  { value: 'papers_and_articles', label: 'Papers & articles' },
  { value: 'off', label: 'Off' },
];

function userDisplayName(user: User | null): string {
  if (!user) return 'Connected';
  const full = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  return full || user.username || user.email || 'Connected';
}

function buildPopupMetaLine(pageData: ExtractedPageData | null, tabUrl: string): string {
  const base = buildMetaLine(pageData, tabUrl);
  const author =
    pageData?.academic?.authors?.[0] ||
    pageData?.metadata.author?.split(/[,;]/)[0]?.trim() ||
    '';
  if (author && base && !base.toLowerCase().includes(author.toLowerCase())) {
    const firstAuthor =
      pageData?.academic?.authors && pageData.academic.authors.length > 1
        ? `${author} et al.`
        : author;
    return `${firstAuthor} · ${base}`;
  }
  return base || author;
}

export default function Popup() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [offline, setOffline] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);

  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [copiedCite, setCopiedCite] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [themePref, setThemePref] = useState<ThemePreference>('system');
  const [pillMode, setPillMode] = useState<InPagePillMode>('academic_only');

  const windowIdRef = useRef<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Cache current windowId on mount so Side Panel launcher buttons call `sidePanel.open({ windowId })`
  // synchronously on line 1 of the click handler (before any await).
  useEffect(() => {
    void chrome.windows
      ?.getCurrent?.()
      .then((win) => {
        if (typeof win?.id === 'number') {
          windowIdRef.current = win.id;
        }
      })
      .catch(() => {});

    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Load theme & pill settings for the PaperPal-page quick controls
  useEffect(() => {
    void Promise.all([loadThemePreference(), storage.getPillMode()]).then(([theme, mode]) => {
      setThemePref(theme);
      setPillMode(mode);
    });

    const handlePrefChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[THEME_STORAGE_KEY]) {
        const val = changes[THEME_STORAGE_KEY].newValue;
        if (val === 'system' || val === 'light' || val === 'dark') setThemePref(val);
      }
      if (changes[STORAGE_KEYS.PILL_MODE]) {
        const val = changes[STORAGE_KEYS.PILL_MODE].newValue;
        if (val === 'papers_and_articles' || val === 'academic_only' || val === 'off') {
          setPillMode(val);
        }
      }
    };

    chrome.storage?.onChanged?.addListener(handlePrefChange);
    return () => {
      chrome.storage?.onChanged?.removeListener(handlePrefChange);
    };
  }, []);

  const {
    index: libraryIndex,
    folderOptions,
    folderNameById,
    refresh: refreshLibraryIndex,
  } = useLibraryIndex(isAuthenticated);

  const { usage, refresh: refreshUsage } = useUsage(isAuthenticated);

  const {
    tabId,
    tabUrl,
    tabTitle,
    pageData,
    loading: loadingPage,
    restricted,
    isPaperPalPage,
    error: extractError,
    duplicate,
    refresh: refreshTab,
  } = useActiveTabContext(isAuthenticated, libraryIndex);

  // Load persisted last-chosen folder
  useEffect(() => {
    void storage.getLastFolderId().then((id) => {
      if (id !== null) setSelectedFolderId(id);
    });
  }, []);

  // Validate selected folder still exists in owned folders once index loads
  useEffect(() => {
    if (!libraryIndex || selectedFolderId === null) return;
    const stillOwned = folderOptions.some((f) => f.id === selectedFolderId);
    if (!stillOwned) {
      setSelectedFolderId(null);
      void storage.setLastFolderId(null);
    }
  }, [folderOptions, libraryIndex, selectedFolderId]);

  // Auth status + storage reactivity
  useEffect(() => {
    let disposed = false;

    const loadAuth = async () => {
      try {
        const response = (await chrome.runtime.sendMessage({
          action: 'getAuthStatus',
          verify: true,
        })) as MessageResponse<AuthStatusData> | undefined;

        if (disposed) return;

        if (response?.success && response.data) {
          setIsAuthenticated(response.data.isAuthenticated);
          setUser(response.data.user);
          setRevoked(Boolean(response.data.revoked));
          setOffline(Boolean(response.data.offline));
        } else {
          setIsAuthenticated(false);
          setUser(null);
        }
      } catch {
        if (!disposed) {
          setIsAuthenticated(false);
          setUser(null);
        }
      } finally {
        if (!disposed) setAuthLoading(false);
      }
    };

    void loadAuth();

    const handleAuthChange = (
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.USER]) {
        setUser((changes[STORAGE_KEYS.USER].newValue as User | undefined) ?? null);
      }
      if (changes[STORAGE_KEYS.TOKEN]) {
        const nextToken = changes[STORAGE_KEYS.TOKEN].newValue;
        const connected = typeof nextToken === 'string' && nextToken.trim().length > 0;
        setIsAuthenticated(connected);
        if (connected) {
          setRevoked(false);
          setOffline(false);
        } else {
          setUser(null);
        }
      }
    };

    chrome.storage?.onChanged?.addListener(handleAuthChange);
    return () => {
      disposed = true;
      chrome.storage?.onChanged?.removeListener(handleAuthChange);
    };
  }, []);

  const handleFolderChange = useCallback((folderId: number | null) => {
    setSelectedFolderId(folderId);
    void storage.setLastFolderId(folderId);
  }, []);

  const handleRefreshLibraryAndUsage = useCallback(async () => {
    await Promise.all([refreshLibraryIndex(true), refreshUsage(true)]);
  }, [refreshLibraryIndex, refreshUsage]);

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
    onFolderChange: handleFolderChange,
    usage,
    onRefreshLibraryAndUsage: handleRefreshLibraryAndUsage,
  });

  const openSidePanel = useCallback(
    (tab?: 'ask' | 'library' | 'cite') => {
      const windowId = windowIdRef.current;
      // CRITICAL: Invoke chrome.sidePanel.open synchronously inside the click gesture before any await!
      const openPromise =
        typeof windowId === 'number' && chrome.sidePanel?.open
          ? chrome.sidePanel.open({ windowId }).catch(() => undefined)
          : Promise.resolve();

      const intentPromise = tab
        ? chrome.runtime
            .sendMessage({
              action: 'setPendingIntent',
              intent: {
                type: 'switch_tab',
                tab,
                tabId: tabId ?? undefined,
                createdAt: Date.now(),
              } satisfies PendingSidePanelIntent,
            })
            .catch(() => undefined)
        : Promise.resolve();

      void Promise.all([openPromise, intentPromise]).finally(() => {
        window.close();
      });
    },
    [tabId]
  );

  const handleCopyApa = useCallback(async () => {
    if (!pageData || restricted) return;
    const apa = formatCitation(
      {
        url: pageData.canonicalUrl || pageData.url,
        title: pageData.title,
        author: pageData.metadata.author,
        authors: pageData.academic?.authors,
        siteName: pageData.metadata.siteName,
        domain: pageData.metadata.domain,
        publishedDate:
          pageData.academic?.publicationDate ||
          (pageData.academic?.publicationYear ? String(pageData.academic.publicationYear) : undefined) ||
          pageData.metadata.publishedDate,
        journal: pageData.academic?.journal,
        doi: pageData.academic?.doi,
        volume: pageData.academic?.volume,
        issue: pageData.academic?.issue,
        pages: pageData.academic?.pages,
        publisher: pageData.academic?.publisher,
      },
      'apa'
    );
    try {
      await navigator.clipboard.writeText(apa);
      setCopiedCite(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedCite(false), 1500);
    } catch {
      // Clipboard blocked — open Cite tab in Side Panel instead
      openSidePanel('cite');
    }
  }, [openSidePanel, pageData, restricted]);

  const handleCycleTheme = async () => {
    const next = NEXT_THEME[themePref];
    setThemePref(next);
    await saveThemePreference(next);
  };

  const handlePillModeChange = async (next: InPagePillMode) => {
    setPillMode(next);
    await storage.setPillMode(next);
  };

  const ThemeIcon = themePref === 'dark' ? Moon : themePref === 'light' ? Sun : Monitor;

  if (authLoading) {
    return (
      <div
        className="flex h-36 w-[340px] items-center justify-center bg-background text-muted-foreground"
        role="status"
        aria-label="Checking PaperPal connection"
      >
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <ConnectView
        compact
        revoked={revoked}
        onConnected={(connectedUser) => {
          setIsAuthenticated(true);
          setUser(connectedUser);
          setRevoked(false);
          setOffline(false);
        }}
      />
    );
  }

  const isSaved = Boolean(effectiveSaved) && capture.phase !== 'error';
  const badge = badgeForPage(pageData?.pageKind, restricted, isPaperPalPage, isSaved);
  const displayTitle = pageData?.title || tabTitle || 'Loading page…';
  const metaLine = buildPopupMetaLine(pageData, tabUrl);
  const quotaText = formatQuotaSummary(usage);
  const savedFolderName =
    effectiveSaved?.folder != null ? folderNameById.get(effectiveSaved.folder) : undefined;
  const primaryCtaLabel =
    pageData?.pageKind === 'direct_pdf'
      ? 'Import PDF'
      : isPdfCapture
        ? 'Save PDF'
        : 'Save article';

  return (
    <div className="flex w-[340px] flex-col bg-background text-foreground">
      {/* Top Bar */}
      <header className="flex h-10 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex items-center gap-1.5">
          <span
            className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
            aria-hidden="true"
          >
            <BookOpen className="size-3" />
          </span>
          <span className="text-[12.5px] font-semibold tracking-tight text-foreground">
            PaperPal
          </span>
        </div>

        <button
          type="button"
          onClick={() => void chrome.tabs.create({ url: `${WEB_URL}/library` })}
          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <span>Library</span>
          <ArrowUpRight className="size-3" aria-hidden="true" />
        </button>
      </header>

      {/* State 2: On PaperPal */}
      {isPaperPalPage ? (
        <div className="space-y-3 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`size-2 shrink-0 rounded-full ${offline ? 'bg-warning' : 'bg-success'}`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-foreground">
                  {userDisplayName(user)}
                </p>
                {quotaText && (
                  <p className="text-[11px] tabular-nums text-muted-foreground">{quotaText}</p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCycleTheme()}
                aria-label={`Theme: ${THEME_LABEL[themePref]}`}
                title={`Theme: ${THEME_LABEL[themePref]}`}
                className="inline-flex size-7 items-center justify-center rounded-md border border-border bg-card text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ThemeIcon className="size-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setShowSettings((prev) => !prev)}
                aria-expanded={showSettings}
                aria-label="Extension settings"
                title="Extension settings"
                className={`inline-flex size-7 items-center justify-center rounded-md border border-border transition-colors ${
                  showSettings
                    ? 'bg-accent text-foreground'
                    : 'bg-card text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <Settings className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <p className="text-[11.5px] leading-relaxed text-muted-foreground">
            Open any paper or web article to save it here. Use the side panel to search your library
            or ask AI.
          </p>

          {showSettings && (
            <div className="space-y-1.5 rounded-md border border-border bg-muted/40 p-2.5">
              <p className="text-[11px] font-medium text-muted-foreground">In-page save button</p>
              <div className="space-y-1">
                {PILL_MODES.map((opt) => (
                  <label
                    key={opt.value}
                    className="flex cursor-pointer items-center gap-2 text-[11.5px] text-foreground"
                  >
                    <input
                      type="radio"
                      name="popupPillMode"
                      value={opt.value}
                      checked={pillMode === opt.value}
                      onChange={() => void handlePillModeChange(opt.value)}
                      className="size-3 accent-primary"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => openSidePanel()}
            className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <PanelRight className="size-3.5" aria-hidden="true" />
            <span>Open Side Panel</span>
          </button>
        </div>
      ) : restricted ? (
        /* State 3: Browser restricted page */
        <div className="space-y-3 p-3.5">
          <div className="space-y-1">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-none ${badge.className}`}
            >
              {badge.label}
            </span>
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Browser system pages can&apos;t be captured, but you can still search your library in
              the side panel.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openSidePanel('library')}
              className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
            >
              <Search className="size-3.5" aria-hidden="true" />
              <span>Search Library</span>
            </button>
            <button
              type="button"
              onClick={() => openSidePanel()}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              <PanelRight className="size-3.5" aria-hidden="true" />
              <span>Side Panel</span>
            </button>
          </div>
        </div>
      ) : (
        /* State 4: Regular webpage / Article / Paper / Direct PDF */
        <>
          <section aria-label="Capture current page" className="space-y-2.5 p-3.5">
            {/* Page badge + metadata */}
            <div className="flex items-center justify-between gap-2">
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-none ${badge.className}`}
              >
                {isSaved && <Check className="size-2.5" aria-hidden="true" />}
                {badge.label}
              </span>
              {quotaText && (
                <span className="truncate text-[10.5px] tabular-nums text-muted-foreground">
                  {quotaText}
                </span>
              )}
            </div>

            {/* Title & meta line */}
            {loadingPage && !pageData ? (
              <div className="space-y-1.5 py-0.5" aria-label="Reading page metadata">
                <div className="pp-shimmer h-3.5 w-4/5 rounded" />
                <div className="pp-shimmer h-3 w-1/2 rounded" />
              </div>
            ) : (
              <div className="space-y-0.5">
                <h1
                  className="line-clamp-2 text-[13.5px] font-semibold leading-snug text-foreground"
                  title={displayTitle}
                >
                  {displayTitle}
                </h1>
                {metaLine && (
                  <p className="truncate text-[11px] text-muted-foreground" title={metaLine}>
                    {metaLine}
                  </p>
                )}
              </div>
            )}

            {/* Extraction error */}
            {extractError && !loadingPage && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-[11.5px] text-destructive">
                <span className="flex min-w-0 items-center gap-1.5">
                  <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{extractError}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void refreshTab()}
                  className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent"
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  Retry
                </button>
              </div>
            )}

            {/* Interactive Folder Picker + Primary CTA */}
            {pageData && (
              <div className="space-y-2">
                {effectiveSaved && !effectiveSaved.canMove ? (
                  <div className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <Folder className="size-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {savedFolderName ? savedFolderName : 'Shared with me'}
                    </span>
                  </div>
                ) : (
                  <FolderPicker
                    folderOptions={folderOptions}
                    value={effectiveSaved ? effectiveSaved.folder : selectedFolderId}
                    onChange={(folderId) => {
                      if (effectiveSaved) {
                        void moveSavedItem(folderId);
                      } else {
                        handleFolderChange(folderId);
                      }
                    }}
                    onFolderCreated={async () => {
                      await refreshLibraryIndex(true);
                    }}
                    disabled={capture.phase === 'saving'}
                    busy={moving}
                    ariaLabel={effectiveSaved ? 'Move to folder' : 'Save to folder'}
                  />
                )}

                {/* Inline unshare confirmation when moving a shared item breaks sharing */}
                {pendingUnshare && (
                  <div
                    role="alert"
                    className="space-y-1.5 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11px] text-foreground"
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
                  <p role="alert" className="text-[11px] leading-snug text-destructive">
                    {moveError}
                  </p>
                )}

                {/* Primary CTA button */}
                {effectiveSaved && capture.phase !== 'saving' && capture.phase !== 'processing' ? (
                  <button
                    type="button"
                    onClick={() => openSavedItemInPaperPal(effectiveSaved.kind, effectiveSaved.id)}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
                  >
                    <span>Open in PaperPal</span>
                    <ArrowUpRight className="size-3.5" aria-hidden="true" />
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
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {capture.phase === 'saving' ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : isPdfCapture ? (
                      <FileDown className="size-3.5" aria-hidden="true" />
                    ) : (
                      <BookmarkPlus className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{primaryCtaLabel}</span>
                  </button>
                )}

                {!effectiveSaved && blockedReason && (
                  <p className="text-[11px] leading-snug text-muted-foreground">{blockedReason}</p>
                )}
              </div>
            )}

            {/* Automatic Unpaywall OA attribution */}
            {capture.oaSource && capture.phase !== 'error' && (
              <p
                role="status"
                className="flex items-center gap-1.5 rounded-md border border-success/30 bg-success/10 px-2.5 py-1.5 text-[11px] font-medium text-success"
              >
                <Check className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">Saved Open Access copy from {capture.oaSource}</span>
              </p>
            )}

            {/* Live upload / processing status bar */}
            {(capture.phase === 'saving' || capture.phase === 'processing') && (
              <div
                role="status"
                className="flex items-center justify-between gap-2 rounded-md border border-border bg-muted/50 px-2.5 py-1.5 text-[11.5px] text-muted-foreground"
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

            {/* Capture error & paywall recovery actions */}
            {capture.phase === 'error' && capture.errorText && (
              <div
                role="alert"
                className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-[11.5px] text-destructive"
              >
                <div className="flex items-start gap-1.5">
                  <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span className="leading-snug">{capture.errorText}</span>
                </div>
                {capture.errorCode === 'not_pdf' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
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
                        className="inline-flex h-6 items-center gap-1 text-[11px] font-medium text-primary hover:underline"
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

          {/* Bottom Companion Side-Panel Launcher Strip */}
          <footer className="flex items-center gap-1.5 border-t border-border bg-card/60 px-3 py-2">
            <button
              type="button"
              onClick={() => openSidePanel('ask')}
              className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-border bg-background px-2 text-[11.5px] font-medium text-foreground transition-colors hover:bg-accent"
            >
              <MessageSquare className="size-3 text-primary" aria-hidden="true" />
              <span>Ask AI</span>
            </button>

            <button
              type="button"
              onClick={() => openSidePanel('library')}
              className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-border bg-background px-2 text-[11.5px] font-medium text-foreground transition-colors hover:bg-accent"
            >
              <Search className="size-3 text-muted-foreground" aria-hidden="true" />
              <span>Library</span>
            </button>

            <div className="inline-flex h-7 flex-1 items-stretch overflow-hidden rounded-md border border-border bg-background">
              <button
                type="button"
                onClick={() => void handleCopyApa()}
                disabled={!pageData}
                title="Copy APA citation"
                className="inline-flex flex-1 items-center justify-center gap-1 px-2 text-[11.5px] font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
              >
                {copiedCite ? (
                  <>
                    <Check className="size-3 text-success" aria-hidden="true" />
                    <span className="text-success">Copied</span>
                  </>
                ) : (
                  <>
                    <Quote className="size-3 text-muted-foreground" aria-hidden="true" />
                    <span>Cite</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => openSidePanel('cite')}
                aria-label="Open all citation styles in side panel"
                title="All 6 styles & edit metadata in side panel"
                className="inline-flex items-center justify-center border-l border-border px-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ChevronRight className="size-3" aria-hidden="true" />
              </button>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
