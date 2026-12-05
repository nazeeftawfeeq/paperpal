import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isRestrictedUrl } from '../../background/tabState';
import { findDuplicateInIndex, type DuplicateMatch } from '../../extract/duplicateMatch';
import { isAllowedWebOrigin } from '../../shared/config';
import type { LibraryIndex } from '../../shared/types/api';
import type { ExtractedPageData, MessageResponse } from '../../shared/types/messages';

const PAPERPAL_HOSTS = new Set(['paperpal.nazeef.dev', 'paperpal-api.nazeef.dev']);

export function isPaperPalAppUrl(url?: string | null): boolean {
  if (!url) return false;
  if (isAllowedWebOrigin(url)) return true;
  try {
    const parsed = new URL(url);
    return PAPERPAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isExtensionBlockedPage(url?: string | null): boolean {
  if (isRestrictedUrl(url)) return true;
  try {
    const parsed = new URL(url as string);
    const host = parsed.hostname.toLowerCase();
    if (host === 'chromewebstore.google.com') return true;
    if (host === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return true;
    if (host === 'microsoftedge.microsoft.com' && parsed.pathname.startsWith('/addons')) return true;
    return false;
  } catch {
    return true;
  }
}

export interface ActiveTabContext {
  tabId: number | null;
  tabUrl: string;
  tabTitle: string;
  pageData: ExtractedPageData | null;
  loading: boolean;
  restricted: boolean;
  isPaperPalPage: boolean;
  error: string | null;
  duplicate: DuplicateMatch | null;
  followMode: boolean;
  toggleFollowMode: () => void;
  setFollowMode: (follow: boolean) => void;
  refresh: (overrideTabId?: number) => Promise<void>;
  fetchCurrentSelection: () => Promise<string>;
}

export function useActiveTabContext(
  enabled: boolean,
  libraryIndex: LibraryIndex | null
): ActiveTabContext {
  const [followMode, setFollowModeState] = useState(true);
  const [tabId, setTabId] = useState<number | null>(null);
  const [tabUrl, setTabUrl] = useState('');
  const [tabTitle, setTabTitle] = useState('');
  const [pageData, setPageData] = useState<ExtractedPageData | null>(null);
  const [loading, setLoading] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [isPaperPalPage, setIsPaperPalPage] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const followRef = useRef(followMode);
  followRef.current = followMode;

  const activeTabIdRef = useRef<number | null>(tabId);
  activeTabIdRef.current = tabId;

  const requestIdRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const extractForTab = useCallback(async (targetTab?: chrome.tabs.Tab) => {
    const reqId = ++requestIdRef.current;
    let tab = targetTab;

    if (!tab) {
      try {
        const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
        tab = active;
      } catch {
        tab = undefined;
      }
    }

    if (reqId !== requestIdRef.current) return;

    if (!tab?.id) {
      setTabId(null);
      setTabUrl('');
      setTabTitle('');
      setPageData(null);
      setRestricted(true);
      setIsPaperPalPage(false);
      setError(null);
      setLoading(false);
      return;
    }

    const resolvedId = tab.id;
    const resolvedUrl = tab.url || '';
    const resolvedTitle = tab.title || '';

    setTabId(resolvedId);
    setTabUrl(resolvedUrl);
    setTabTitle(resolvedTitle);

    if (isPaperPalAppUrl(resolvedUrl)) {
      setPageData(null);
      setRestricted(true);
      setIsPaperPalPage(true);
      setError(null);
      setLoading(false);
      return;
    }

    if (isExtensionBlockedPage(resolvedUrl)) {
      setPageData(null);
      setRestricted(true);
      setIsPaperPalPage(false);
      setError(null);
      setLoading(false);
      return;
    }

    setRestricted(false);
    setIsPaperPalPage(false);
    setLoading(true);
    setError(null);

    try {
      const response = (await chrome.runtime.sendMessage({
        action: 'extractTab',
        tabId: resolvedId,
      })) as MessageResponse<ExtractedPageData> | undefined;

      if (reqId !== requestIdRef.current) return;

      if (response?.success && response.data) {
        setPageData(response.data);
        setTabUrl(response.data.url || resolvedUrl);
        setTabTitle(response.data.title || resolvedTitle);
        setRestricted(response.data.pageKind === 'restricted');
        setError(null);
      } else {
        setPageData(null);
        setError(
          response && !response.success
            ? response.error
            : 'Could not read this page. Try reloading the tab.'
        );
      }
    } catch (err) {
      if (reqId !== requestIdRef.current) return;
      setPageData(null);
      setError(
        err instanceof Error ? err.message : 'Could not read this page. Try reloading the tab.'
      );
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const refresh = useCallback(
    async (overrideTabId?: number) => {
      if (!enabled) return;
      if (typeof overrideTabId === 'number') {
        try {
          const tab = await chrome.tabs.get(overrideTabId);
          await extractForTab(tab);
          return;
        } catch {
          // Fall back to active tab
        }
      }
      if (!followRef.current && activeTabIdRef.current !== null) {
        try {
          const pinnedTab = await chrome.tabs.get(activeTabIdRef.current);
          await extractForTab(pinnedTab);
          return;
        } catch {
          // Pinned tab may have closed; fall back to active tab
        }
      }
      await extractForTab();
    },
    [enabled, extractForTab]
  );

  const setFollowMode = useCallback(
    (nextFollow: boolean) => {
      setFollowModeState(nextFollow);
      followRef.current = nextFollow;
      if (nextFollow && enabled) {
        void extractForTab();
      }
    },
    [enabled, extractForTab]
  );

  const toggleFollowMode = useCallback(() => {
    setFollowMode(!followRef.current);
  }, [setFollowMode]);

  useEffect(() => {
    if (!enabled) {
      setPageData(null);
      setLoading(false);
      setError(null);
      setRestricted(false);
      setIsPaperPalPage(false);
      return;
    }

    void extractForTab();

    const clearDebounce = () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };

    const handleTabActivated = (activeInfo: chrome.tabs.TabActiveInfo) => {
      if (!followRef.current) return;
      clearDebounce();
      void chrome.tabs
        .get(activeInfo.tabId)
        .then((tab) => extractForTab(tab))
        .catch(() => {
          void extractForTab();
        });
    };

    const handleTabUpdated = (
      updatedTabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab
    ) => {
      if (!followRef.current) return;
      if (activeTabIdRef.current !== null && updatedTabId !== activeTabIdRef.current) {
        // Only track the active tab in this window
        if (!tab.active) return;
      }

      if (changeInfo.status === 'complete') {
        clearDebounce();
        void extractForTab(tab);
      } else if (changeInfo.url) {
        clearDebounce();
        debounceTimerRef.current = setTimeout(() => {
          void extractForTab(tab);
        }, 350);
      }
    };

    const handleTabRemoved = (removedTabId: number) => {
      if (!followRef.current && activeTabIdRef.current === removedTabId) {
        setFollowModeState(true);
        followRef.current = true;
        void extractForTab();
      }
    };

    chrome.tabs?.onActivated?.addListener(handleTabActivated);
    chrome.tabs?.onUpdated?.addListener(handleTabUpdated);
    chrome.tabs?.onRemoved?.addListener(handleTabRemoved);

    return () => {
      clearDebounce();
      chrome.tabs?.onActivated?.removeListener(handleTabActivated);
      chrome.tabs?.onUpdated?.removeListener(handleTabUpdated);
      chrome.tabs?.onRemoved?.removeListener(handleTabRemoved);
    };
  }, [enabled, extractForTab]);

  const fetchCurrentSelection = useCallback(async (): Promise<string> => {
    const targetId = activeTabIdRef.current;
    if (targetId === null || restricted) return '';

    try {
      const response = (await chrome.tabs.sendMessage(targetId, {
        action: 'getSelection',
      })) as MessageResponse<string> | undefined;
      if (response?.success && typeof response.data === 'string' && response.data.trim()) {
        return response.data.trim();
      }
    } catch {
      // Extractor might not be injected yet (e.g. after a reload); fall back to extractTab
    }

    try {
      const extracted = (await chrome.runtime.sendMessage({
        action: 'extractTab',
        tabId: targetId,
      })) as MessageResponse<ExtractedPageData> | undefined;
      if (extracted?.success && extracted.data?.selection) {
        return extracted.data.selection.trim();
      }
    } catch {
      // Ignore selection failures
    }

    return '';
  }, [restricted]);

  const duplicate = useMemo<DuplicateMatch | null>(() => {
    if (!pageData || !libraryIndex) return null;
    return findDuplicateInIndex(
      {
        url: pageData.url,
        canonicalUrl: pageData.canonicalUrl,
        pdfUrl: pageData.pdfUrl,
        title: pageData.title,
        doi: pageData.academic?.doi,
        arxivId: pageData.academic?.arxivId,
      },
      libraryIndex
    );
  }, [pageData, libraryIndex]);

  return {
    tabId,
    tabUrl,
    tabTitle,
    pageData,
    loading,
    restricted,
    isPaperPalPage,
    error,
    duplicate,
    followMode,
    toggleFollowMode,
    setFollowMode,
    refresh,
    fetchCurrentSelection,
  };
}
