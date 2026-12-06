import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  FileText,
  Loader2,
  MessageSquare,
  Pin,
  PinOff,
  Search,
} from 'lucide-react';
import { storage, STORAGE_KEYS } from '../shared/api/client';
import { WEB_URL } from '../shared/config';
import type { User, WebClip } from '../shared/types/api';
import type {
  AuthStatusData,
  MessageResponse,
  PendingSidePanelIntent,
} from '../shared/types/messages';
import { AskTab } from './components/AskTab';
import { CiteTab } from './components/CiteTab';
import { ConnectView } from './components/ConnectView';
import { ContextCaptureStrip } from './components/ContextCaptureStrip';
import { FooterBar } from './components/FooterBar';
import { LibraryTab } from './components/LibraryTab';
import { useActiveTabContext } from './hooks/useActiveTabContext';
import { useLibraryIndex } from './hooks/useLibraryIndex';
import { useUsage } from './hooks/useUsage';

type TabId = 'ask' | 'library' | 'cite';

export default function SidePanel() {
  const [activeTab, setActiveTab] = useState<TabId>('ask');
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [revoked, setRevoked] = useState(false);
  const [offline, setOffline] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);

  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [savedClipOverride, setSavedClipOverride] = useState<WebClip | null>(null);
  const [savedDocIdOverride, setSavedDocIdOverride] = useState<number | null>(null);
  const [quote, setQuote] = useState<string | null>(null);
  const [externalSearch, setExternalSearch] = useState<{ query: string; seq: number } | null>(null);
  const [saveTriggerSeq, setSaveTriggerSeq] = useState(0);

  const manualDisconnectRef = useRef(false);

  const {
    index: libraryIndex,
    loading: loadingIndex,
    error: indexError,
    folderOptions,
    folderNameById,
    refresh: refreshLibraryIndex,
  } = useLibraryIndex(isAuthenticated);

  const {
    usage,
    loading: loadingUsage,
    refresh: refreshUsage,
  } = useUsage(isAuthenticated);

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
    followMode,
    toggleFollowMode,
    refresh: refreshTab,
    fetchCurrentSelection,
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

  // Clear saved overrides when switching to a different page URL
  const currentUrl = pageData?.url || tabUrl;
  const prevUrlRef = useRef(currentUrl);
  useEffect(() => {
    if (prevUrlRef.current !== currentUrl) {
      prevUrlRef.current = currentUrl;
      setSavedClipOverride(null);
      setSavedDocIdOverride(null);
    }
  }, [currentUrl]);

  const handleFolderChange = useCallback((folderId: number | null) => {
    setSelectedFolderId(folderId);
    void storage.setLastFolderId(folderId);
  }, []);

  // Auth verification + live storage reactivity
  useEffect(() => {
    let disposed = false;

    const verifyAuth = async () => {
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
        if (!disposed) {
          setAuthLoading(false);
        }
      }
    };

    void verifyAuth();

    const handleStorageChange = (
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
          void storage.getStoredUser().then((stored) => {
            if (!disposed && stored) setUser(stored);
          });
        } else {
          setUser(null);
          setSavedClipOverride(null);
          setSavedDocIdOverride(null);
          setQuote(null);
          if (!manualDisconnectRef.current) {
            setRevoked(true);
          }
          manualDisconnectRef.current = false;
        }
      }
    };

    chrome.storage?.onChanged?.addListener(handleStorageChange);
    return () => {
      disposed = true;
      chrome.storage?.onChanged?.removeListener(handleStorageChange);
    };
  }, []);

  // Handle pending intents from right-click context menus (on mount & while already open)
  const applyPendingIntent = useCallback(
    (intent: PendingSidePanelIntent | null | undefined) => {
      if (!intent) return;
      if (intent.type === 'ask_selection') {
        setActiveTab('ask');
        setQuote(intent.text);
        if (typeof intent.tabId === 'number') {
          void refreshTab(intent.tabId);
        }
      } else if (intent.type === 'search_selection') {
        setActiveTab('library');
        setExternalSearch({ query: intent.text, seq: Date.now() });
      } else if (intent.type === 'save_page') {
        if (typeof intent.tabId === 'number') {
          void refreshTab(intent.tabId);
        }
        setSaveTriggerSeq((seq) => seq + 1);
      } else if (intent.type === 'switch_tab') {
        setActiveTab(intent.tab);
        if (typeof intent.tabId === 'number') {
          void refreshTab(intent.tabId);
        }
      }
    },
    [refreshTab]
  );

  const lastRefreshAtRef = useRef(0);

  const handleRefreshLibraryAndUsage = useCallback(async () => {
    const now = Date.now();
    if (now - lastRefreshAtRef.current < 150) return;
    lastRefreshAtRef.current = now;
    await Promise.all([refreshLibraryIndex(true), refreshUsage(true)]);
  }, [refreshLibraryIndex, refreshUsage]);

  useEffect(() => {
    if (!isAuthenticated) return;

    void (chrome.runtime.sendMessage({
      action: 'consumePendingIntent',
    }) as Promise<MessageResponse<PendingSidePanelIntent | null> | undefined>)
      .then((res) => {
        if (res?.success && res.data) {
          applyPendingIntent(res.data);
        }
      })
      .catch(() => {});

    const handleRuntimeMessage = (message: unknown) => {
      if (!message || typeof message !== 'object') return;
      const typed = message as { type?: string; intent?: PendingSidePanelIntent };

      if (typed.type === 'PAPERPAL_PENDING_INTENT') {
        // Consume from session storage so it isn't replayed on reload
        void chrome.runtime
          .sendMessage({ action: 'consumePendingIntent' })
          .catch(() => {});
        applyPendingIntent(typed.intent);
        return;
      }

      if (typed.type === 'PAPERPAL_LIBRARY_UPDATED') {
        void handleRefreshLibraryAndUsage();
      }
    };

    chrome.runtime?.onMessage?.addListener?.(handleRuntimeMessage);
    return () => {
      chrome.runtime?.onMessage?.removeListener?.(handleRuntimeMessage);
    };
  }, [applyPendingIntent, handleRefreshLibraryAndUsage, isAuthenticated]);

  const handleDisconnect = useCallback(async () => {
    manualDisconnectRef.current = true;
    try {
      await chrome.runtime.sendMessage({ action: 'disconnect' });
    } finally {
      setIsAuthenticated(false);
      setUser(null);
      setRevoked(false);
      setOffline(false);
      setSavedClipOverride(null);
      setSavedDocIdOverride(null);
      setQuote(null);
    }
  }, []);

  if (authLoading) {
    return (
      <div
        className="flex h-screen items-center justify-center bg-background text-muted-foreground"
        role="status"
        aria-label="Checking PaperPal connection"
      >
        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <ConnectView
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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      {/* Brand Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border bg-background px-3.5">
        <div className="flex items-center gap-2">
          <span
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
            aria-hidden="true"
          >
            <BookOpen className="size-3.5" />
          </span>
          <span className="text-[13px] font-semibold tracking-tight text-foreground">
            PaperPal
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleFollowMode}
            aria-pressed={!followMode}
            title={
              followMode
                ? 'Following active tab — click to pin this page'
                : 'Pinned to this tab — click to follow active tab'
            }
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition-colors ${
              followMode
                ? 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground'
                : 'border-primary/35 bg-primary/10 text-primary'
            }`}
          >
            {followMode ? (
              <>
                <PinOff className="size-3" aria-hidden="true" />
                <span>Following</span>
              </>
            ) : (
              <>
                <Pin className="size-3" aria-hidden="true" />
                <span>Pinned</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void chrome.tabs.create({ url: `${WEB_URL}/library` })}
            title="Open PaperPal Library"
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-card px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
          >
            <span>Library</span>
            <ArrowUpRight className="size-3" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Pinned Context & Capture Strip */}
      <ContextCaptureStrip
        tabId={tabId}
        pageData={pageData}
        tabTitle={tabTitle}
        tabUrl={tabUrl}
        loading={loadingPage}
        restricted={restricted}
        isPaperPalPage={isPaperPalPage}
        extractError={extractError}
        duplicate={duplicate}
        libraryIndex={libraryIndex}
        folderOptions={folderOptions}
        folderNameById={folderNameById}
        selectedFolderId={selectedFolderId}
        onFolderChange={handleFolderChange}
        usage={usage}
        saveTriggerSeq={saveTriggerSeq}
        onSavedDocument={(docId) => setSavedDocIdOverride(docId)}
        onSavedArticle={(clip) => setSavedClipOverride(clip)}
        onRefreshTab={() => void refreshTab()}
        onRefreshLibraryAndUsage={handleRefreshLibraryAndUsage}
      />

      {/* Segmented Tab Switcher */}
      <div className="shrink-0 border-b border-border bg-background px-3.5 py-2">
        <div role="tablist" aria-label="PaperPal views" className="flex rounded-md bg-muted p-0.5">
          {(
            [
              { id: 'ask', label: 'Ask', icon: MessageSquare },
              { id: 'library', label: 'Library', icon: Search },
              { id: 'cite', label: 'Cite', icon: FileText },
            ] as const
          ).map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(id)}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-sm px-2 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-background font-semibold text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content — kept mounted to preserve chat/search state across switches */}
      <main className="relative min-h-0 flex-1 overflow-hidden">
        <div
          role="tabpanel"
          aria-label="Ask"
          className={`h-full ${activeTab === 'ask' ? '' : 'hidden'}`}
        >
          <AskTab
            pageData={pageData}
            loadingPage={loadingPage}
            restricted={restricted}
            isPaperPalPage={isPaperPalPage}
            duplicate={duplicate}
            libraryIndex={libraryIndex}
            savedClipOverride={savedClipOverride}
            savedDocIdOverride={savedDocIdOverride}
            quote={quote}
            onSetQuote={setQuote}
            fetchCurrentSelection={fetchCurrentSelection}
            usage={usage}
            onRefreshUsage={() => refreshUsage(true)}
            onRefreshLibrary={() => refreshLibraryIndex(true)}
            onSwitchToLibrary={() => setActiveTab('library')}
            onRequestSave={() => setSaveTriggerSeq((seq) => seq + 1)}
          />
        </div>

        <div
          role="tabpanel"
          aria-label="Library"
          className={`h-full ${activeTab === 'library' ? '' : 'hidden'}`}
        >
          <LibraryTab
            index={libraryIndex}
            loadingIndex={loadingIndex}
            indexError={indexError}
            folderNameById={folderNameById}
            onRefreshIndex={() => void refreshLibraryIndex(true)}
            pageData={pageData}
            restricted={restricted}
            externalSearch={externalSearch}
          />
        </div>

        <div
          role="tabpanel"
          aria-label="Cite"
          className={`h-full ${activeTab === 'cite' ? '' : 'hidden'}`}
        >
          <CiteTab pageData={pageData} restricted={restricted} />
        </div>
      </main>

      {/* Quiet Footer & Settings */}
      <FooterBar
        user={user}
        offline={offline}
        usage={usage}
        loadingUsage={loadingUsage}
        onRefreshUsage={() => void refreshUsage(true)}
        onDisconnect={handleDisconnect}
      />
    </div>
  );
}
