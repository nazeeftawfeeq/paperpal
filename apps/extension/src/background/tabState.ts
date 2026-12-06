/**
 * Per-tab page classification cache and dynamic toolbar badge manager.
 *
 * - Displays a subtle `PDF` badge on direct PDF tabs and detected academic paper pages.
 * - Clears the badge on all other tabs.
 * - Supports transient action feedback (`…` -> `✓` / `!`) for `quick-save` (`Alt+Shift+S`),
 *   restoring the tab's normal badge afterward.
 */
import type { PageKind, TabClassificationState } from '../shared/types/messages';

const BADGE_COLORS = {
  pdf: '#3b5bdb',
  saving: '#3b5bdb',
  saved: '#2b8a3e',
  error: '#c92a2a',
} as const;

const ACADEMIC_PAPER_PATTERNS: RegExp[] = [
  /^https?:\/\/(?:www\.)?arxiv\.org\/(?:abs|html)\//i,
  /^https?:\/\/ar5iv\.labs\.arxiv\.org\/html\//i,
  /^https?:\/\/(?:www\.)?(?:bio|med)rxiv\.org\/content\//i,
  /^https?:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/\d+/i,
  /^https?:\/\/pmc\.ncbi\.nlm\.nih\.gov\/articles\//i,
  /^https?:\/\/openreview\.net\/forum/i,
  /^https?:\/\/(?:www\.)?semanticscholar\.org\/paper\//i,
  /^https?:\/\/aclanthology\.org\/[A-Za-z0-9][A-Za-z0-9._-]+\/?$/i,
  /^https?:\/\/ieeexplore\.ieee\.org\/(?:abstract\/)?document\/\d+/i,
  /^https?:\/\/ieeexplore\.ieee\.org\/stamp\/stamp\.jsp/i,
  /^https?:\/\/(?:www\.)?nature\.com\/articles\//i,
  /^https?:\/\/(?:www\.)?sciencedirect\.com\/science\/article\//i,
  /^https?:\/\/link\.springer\.com\/(?:article|chapter)\//i,
  /^https?:\/\/dl\.acm\.org\/doi\//i,
  /^https?:\/\/zenodo\.org\/records?\/\d+/i,
  /^https?:\/\/journals\.plos\.org\/[^/]+\/article/i,
  /^https?:\/\/(?:www\.)?frontiersin\.org\/(?:journals\/[^/]+\/)?articles\//i,
  /^https?:\/\/(?:[a-z0-9-]+\.)?onlinelibrary\.wiley\.com\/doi\//i,
];

const DIRECT_PDF_PATTERNS: RegExp[] = [
  /\.pdf(?:$|[?#])/i,
  /^https?:\/\/(?:www\.)?arxiv\.org\/pdf\//i,
  /^https?:\/\/openreview\.net\/pdf(?:\?|$)/i,
];

const tabStates = new Map<number, TabClassificationState>();
const feedbackTimers = new Map<number, ReturnType<typeof setTimeout>>();

export function isRestrictedUrl(url?: string | null): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol !== 'http:' && parsed.protocol !== 'https:';
  } catch {
    return true;
  }
}

/**
 * Fast, synchronous URL-only classifier used on tab switches and URL updates before
 * content-script inspection runs.
 */
export function classifyUrlQuick(url?: string | null): PageKind {
  if (isRestrictedUrl(url)) return 'restricted';
  const raw = url as string;

  if (DIRECT_PDF_PATTERNS.some((pattern) => pattern.test(raw))) {
    return 'direct_pdf';
  }
  if (ACADEMIC_PAPER_PATTERNS.some((pattern) => pattern.test(raw))) {
    return 'academic_paper';
  }
  return 'general_web';
}

async function applyBadge(tabId: number, text: string, color?: string): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.action) return;
  try {
    await chrome.action.setBadgeText({ tabId, text });
    if (text && color) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color });
      if (typeof chrome.action.setBadgeTextColor === 'function') {
        await chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' });
      }
    }
  } catch {
    // Tab may have closed while updating the badge
  }
}

async function syncBadgeForState(
  tabId: number,
  state: { pageKind: PageKind; isSaved?: boolean }
): Promise<void> {
  // Do not clobber active quick-save feedback
  if (feedbackTimers.has(tabId)) return;

  if (state.isSaved) {
    await applyBadge(tabId, '✓', BADGE_COLORS.saved);
  } else if (state.pageKind === 'direct_pdf' || state.pageKind === 'academic_paper') {
    await applyBadge(tabId, 'PDF', BADGE_COLORS.pdf);
  } else {
    await applyBadge(tabId, '');
  }
}

export async function setTabClassification(
  tabId: number,
  state: { url: string; pageKind: PageKind; pdfUrl?: string | null; isSaved?: boolean }
): Promise<TabClassificationState> {
  const prev = tabStates.get(tabId);
  const sameUrl = Boolean(prev && prev.url === state.url);
  const resolvedSaved =
    state.isSaved !== undefined ? state.isSaved : sameUrl ? Boolean(prev?.isSaved) : false;

  const entry: TabClassificationState = {
    tabId,
    url: state.url,
    pageKind: state.pageKind,
    pdfUrl: state.pdfUrl ?? null,
    isSaved: resolvedSaved,
    updatedAt: Date.now(),
  };
  tabStates.set(tabId, entry);
  await syncBadgeForState(tabId, entry);
  return entry;
}

export async function setTabSaved(
  tabId: number,
  isSaved: boolean,
  expectedUrl?: string
): Promise<void> {
  const current = tabStates.get(tabId);
  if (!current) {
    if (!expectedUrl) return;
    await setTabClassification(tabId, {
      url: expectedUrl,
      pageKind: classifyUrlQuick(expectedUrl),
      pdfUrl: classifyUrlQuick(expectedUrl) === 'direct_pdf' ? expectedUrl : null,
      isSaved,
    });
    return;
  }
  if (expectedUrl && current.url && current.url !== expectedUrl) {
    // Tab navigated away before async duplicate lookup resolved
    return;
  }
  if (Boolean(current.isSaved) === isSaved) {
    return;
  }
  const updated: TabClassificationState = {
    ...current,
    isSaved,
    updatedAt: Date.now(),
  };
  tabStates.set(tabId, updated);
  await syncBadgeForState(tabId, updated);
}

export async function updateTabFromUrl(
  tabId: number,
  url?: string | null
): Promise<TabClassificationState> {
  const pageKind = classifyUrlQuick(url);
  return setTabClassification(tabId, {
    url: url || '',
    pageKind,
    pdfUrl: pageKind === 'direct_pdf' && url ? url : null,
  });
}

export function getTabState(tabId: number): TabClassificationState | undefined {
  return tabStates.get(tabId);
}

export function clearTabState(tabId: number): void {
  const timer = feedbackTimers.get(tabId);
  if (timer) {
    clearTimeout(timer);
    feedbackTimers.delete(tabId);
  }
  tabStates.delete(tabId);
}

/**
 * Display transient badge feedback on a tab (`…` -> `✓` / `!`) and automatically
 * restore the tab's underlying classification badge afterward.
 */
export async function showActionFeedback(
  tabId: number,
  status: 'saving' | 'saved' | 'error'
): Promise<void> {
  const existing = feedbackTimers.get(tabId);
  if (existing) {
    clearTimeout(existing);
    feedbackTimers.delete(tabId);
  }

  if (status === 'saving') {
    await applyBadge(tabId, '…', BADGE_COLORS.saving);
    // Mark as active feedback with a safety auto-restore after 15 s
    const safetyTimer = setTimeout(() => {
      feedbackTimers.delete(tabId);
      const current = tabStates.get(tabId);
      void syncBadgeForState(tabId, {
        pageKind: current?.pageKind ?? 'general_web',
        isSaved: current?.isSaved,
      });
    }, 15_000);
    feedbackTimers.set(tabId, safetyTimer);
    return;
  }

  const text = status === 'saved' ? '✓' : '!';
  const color = status === 'saved' ? BADGE_COLORS.saved : BADGE_COLORS.error;
  const durationMs = status === 'saved' ? 2500 : 3000;

  await applyBadge(tabId, text, color);
  const restoreTimer = setTimeout(() => {
    feedbackTimers.delete(tabId);
    const current = tabStates.get(tabId);
    void syncBadgeForState(tabId, {
      pageKind: current?.pageKind ?? 'general_web',
      isSaved: current?.isSaved,
    });
  }, durationMs);
  feedbackTimers.set(tabId, restoreTimer);
}
