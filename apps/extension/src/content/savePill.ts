/**
 * Smart In-Page Shadow-DOM Pill & Google Scholar Inline PDF Links (`run_at: "document_idle"`).
 *
 * - Exits in < 5 ms with zero DOM mutations and zero network requests when inside an iframe,
 *   on PaperPal itself, disconnected, muted for this origin, set to `off`, or on non-reading
 *   web apps / feeds / search pages (§3.3).
 * - Never bundles `@mozilla/readability` — article saves invoke on-demand `extract.ts` via
 *   the background service worker only when clicked.
 * - Mounts inside an isolated Shadow DOM with self-contained OKLCH Light/Dark CSS.
 * - On Google Scholar (`scholar.google.*`), injects subtle inline "Save PDF" links next to
 *   search results that expose a direct PDF link instead of a corner pill.
 */
import { extractPageMetadata } from '../extract/academicMeta';
import {
  classifyPage,
  collectProseSignals,
  isGoogleScholarUrl,
} from '../extract/pageClassifier';
import { STORAGE_KEYS } from '../shared/api/client';
import { getAllowedWebOrigins, isAllowedWebOrigin, WEB_URL } from '../shared/config';
import { isThemePreference, resolveTheme, type ThemePreference } from '../shared/theme';
import type { InPagePillMode } from '../shared/types/api';
import type {
  DuplicateMatchResult,
  LibraryUpdatedBroadcast,
  MessageResponse,
  PageKind,
} from '../shared/types/messages';

export const PILL_HOST_ID = 'paperpal-save-pill-host';
const SCHOLAR_ENHANCED_ATTR = 'data-paperpal-scholar-enhanced';

const PILL_CSS = `
:host {
  all: initial;
  position: fixed;
  right: 18px;
  bottom: 18px;
  z-index: 2147483640;
  font-family: "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 12.5px;
  line-height: 1.3;
  -webkit-font-smoothing: antialiased;
}

.pp-root {
  --pp-bg: oklch(1 0 0);
  --pp-fg: oklch(0.205 0.006 285);
  --pp-muted-fg: oklch(0.5 0.016 285);
  --pp-border: oklch(0.89 0.004 285);
  --pp-hover: oklch(0.96 0.004 285);
  --pp-primary: oklch(0.488 0.217 264);
  --pp-primary-soft: oklch(0.955 0.025 264);
  --pp-success: oklch(0.46 0.14 156);
  --pp-success-soft: oklch(0.95 0.03 156);
  --pp-danger: oklch(0.53 0.23 27.3);
  --pp-danger-soft: oklch(0.96 0.03 27);
  --pp-shadow: 0 4px 16px -2px rgb(0 0 0 / 0.12), 0 1px 3px 0 rgb(0 0 0 / 0.08);
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.pp-root[data-theme="dark"] {
  --pp-bg: oklch(0.22 0.006 285);
  --pp-fg: oklch(0.96 0 0);
  --pp-muted-fg: oklch(0.74 0.012 285);
  --pp-border: oklch(1 0 0 / 15%);
  --pp-hover: oklch(0.29 0.006 285);
  --pp-primary: oklch(0.68 0.16 264);
  --pp-primary-soft: oklch(0.28 0.04 264);
  --pp-success: oklch(0.72 0.15 156);
  --pp-success-soft: oklch(0.27 0.04 156);
  --pp-danger: oklch(0.72 0.18 22);
  --pp-danger-soft: oklch(0.28 0.05 22);
  --pp-shadow: 0 6px 20px -2px rgb(0 0 0 / 0.45), 0 1px 3px 0 rgb(0 0 0 / 0.35);
}

.pp-pill {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9999px;
  background: var(--pp-bg);
  color: var(--pp-fg);
  border: 1px solid var(--pp-border);
  box-shadow: var(--pp-shadow);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.pp-main-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 11px 0 8px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--pp-fg);
  font: inherit;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease;
}

.pp-main-btn:hover:not(:disabled) {
  background: var(--pp-hover);
}

.pp-main-btn:disabled {
  cursor: default;
  opacity: 0.85;
}

.pp-main-btn:focus-visible,
.pp-close-btn:focus-visible,
.pp-confirm-btn:focus-visible {
  outline: 2px solid var(--pp-primary);
  outline-offset: 1px;
}

.pp-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 9999px;
  background: var(--pp-primary-soft);
  color: var(--pp-primary);
  flex-shrink: 0;
}

.pp-pill[data-state="saved"] .pp-icon,
.pp-pill[data-state="duplicate"] .pp-icon {
  background: var(--pp-success-soft);
  color: var(--pp-success);
}

.pp-pill[data-state="error"] .pp-icon {
  background: var(--pp-danger-soft);
  color: var(--pp-danger);
}

.pp-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  margin-right: 2px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--pp-muted-fg);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.pp-close-btn:hover {
  background: var(--pp-hover);
  color: var(--pp-fg);
}

.pp-confirm-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
}

.pp-confirm-btn {
  height: 26px;
  padding: 0 9px;
  border: none;
  border-radius: 9999px;
  background: transparent;
  color: var(--pp-muted-fg);
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 140ms ease, color 140ms ease;
}

.pp-confirm-btn:hover {
  background: var(--pp-hover);
  color: var(--pp-fg);
}

.pp-confirm-btn.pp-mute {
  color: var(--pp-danger);
}

.pp-confirm-btn.pp-mute:hover {
  background: var(--pp-danger-soft);
}

.pp-error-toast {
  max-width: 290px;
  padding: 7px 11px;
  border-radius: 10px;
  background: var(--pp-bg);
  color: var(--pp-danger);
  border: 1px solid var(--pp-border);
  box-shadow: var(--pp-shadow);
  font-size: 12px;
  line-height: 1.35;
}

@keyframes pp-spin {
  to { transform: rotate(360deg); }
}

.pp-spin {
  animation: pp-spin 900ms linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .pp-spin {
    animation: none;
  }
}
`;

const SVG_BOOK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>`;
const SVG_CHECK = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>`;
const SVG_SPINNER = `<svg class="pp-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;
const SVG_ALERT = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
const SVG_CLOSE = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

function getSystemDark(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  );
}

function buildItemOpenUrl(kind: 'document' | 'article', id: number): string {
  return kind === 'document' ? `${WEB_URL}/doc/${id}` : `${WEB_URL}/article/${id}`;
}

export function shouldShowPillForKind(
  pageKind: PageKind,
  hasPdfUrl: boolean,
  mode: InPagePillMode
): 'pdf' | 'article' | null {
  if (mode === 'off') return null;
  if (pageKind === 'academic_paper' && hasPdfUrl) {
    return 'pdf';
  }
  if (pageKind === 'article' && mode === 'papers_and_articles') {
    return 'article';
  }
  return null;
}

/**
 * Inject subtle inline "Save PDF" links next to Google Scholar search results that
 * expose a direct PDF link (`.gs_or_ggsm a`).
 */
export function enhanceGoogleScholarResults(doc: Document = document): number {
  const cards = doc.querySelectorAll<HTMLElement>('.gs_r.gs_or.gs_scl, .gs_r');
  let added = 0;

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    if (card.getAttribute(SCHOLAR_ENHANCED_ATTR) === '1') continue;

    const pdfContainer = card.querySelector<HTMLElement>('.gs_or_ggsm');
    const pdfAnchor = pdfContainer?.querySelector<HTMLAnchorElement>('a[href]');
    const pdfUrl = pdfAnchor?.href?.trim();
    if (!pdfContainer || !pdfUrl) continue;

    card.setAttribute(SCHOLAR_ENHANCED_ATTR, '1');

    const titleAnchor = card.querySelector<HTMLAnchorElement>('.gs_rt a');
    const rawTitle = (titleAnchor?.textContent || card.querySelector('.gs_rt')?.textContent || '')
      .replace(/^\[[A-Z]+\]\s*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const title = rawTitle || 'Untitled Paper';
    const pageUrl = titleAnchor?.href || pdfUrl;

    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Save PDF';
    btn.dataset.paperpalScholarSave = '1';
    btn.title = 'Save PDF to PaperPal';
    btn.style.cssText =
      'display:inline-flex;align-items:center;margin-top:4px;padding:2px 7px;border:1px solid #d0d5dd;border-radius:9999px;background:#ffffff;color:#2f4cdd;font-family:system-ui,-apple-system,sans-serif;font-size:11px;font-weight:500;cursor:pointer;line-height:1.4;';

    let savedUrl: string | null = null;
    let busy = false;

    btn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();

      if (savedUrl) {
        window.open(savedUrl, '_blank', 'noopener,noreferrer');
        return;
      }
      if (busy) return;

      busy = true;
      btn.textContent = 'Saving…';
      btn.disabled = true;

      void chrome.runtime
        .sendMessage({
          action: 'savePdf',
          data: { pdfUrl, title, pageUrl },
        })
        .then((response: MessageResponse<{ id: number }>) => {
          busy = false;
          btn.disabled = false;
          if (response?.success && response.data?.id) {
            savedUrl = buildItemOpenUrl('document', response.data.id);
            btn.textContent = 'Saved · Open ↗';
            btn.style.color = '#1f7a4c';
            btn.style.borderColor = '#b7e4c7';
          } else {
            btn.textContent = 'Failed · Retry';
            btn.title = response && !response.success ? response.error : 'Could not save PDF';
            btn.style.color = '#c92a2a';
            btn.style.borderColor = '#ffc9c9';
          }
        })
        .catch(() => {
          busy = false;
          btn.disabled = false;
          btn.textContent = 'Failed · Retry';
          btn.style.color = '#c92a2a';
        });
    });

    const wrapper = doc.createElement('div');
    wrapper.appendChild(btn);
    pdfContainer.appendChild(wrapper);
    added += 1;
  }

  return added;
}

export interface MountedPillHandle {
  unmount: () => void;
  setThemePreference: (pref: ThemePreference) => void;
  setDuplicate: (match: DuplicateMatchResult) => void;
}

export function mountSavePill(options: {
  actionKind: 'pdf' | 'article';
  title: string;
  url: string;
  canonicalUrl: string;
  pdfUrl: string | null;
  author?: string;
  academic?: ReturnType<typeof extractPageMetadata>['academic'];
  themePreference: ThemePreference;
  origin: string;
  doc?: Document;
}): MountedPillHandle {
  const doc = options.doc ?? document;
  // Remove any stale host before mounting
  doc.getElementById(PILL_HOST_ID)?.remove();

  const host = doc.createElement('div');
  host.id = PILL_HOST_ID;
  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = doc.createElement('style');
  styleEl.textContent = PILL_CSS;
  shadow.appendChild(styleEl);

  const root = doc.createElement('div');
  root.className = 'pp-root';
  let currentThemePref: ThemePreference = options.themePreference;

  const syncTheme = () => {
    const resolved = resolveTheme(currentThemePref, getSystemDark());
    root.setAttribute('data-theme', resolved);
  };
  syncTheme();

  const pill = doc.createElement('div');
  pill.className = 'pp-pill';
  pill.setAttribute('data-state', 'idle');

  const mainBtn = doc.createElement('button');
  mainBtn.type = 'button';
  mainBtn.className = 'pp-main-btn';

  const iconSpan = doc.createElement('span');
  iconSpan.className = 'pp-icon';
  const labelSpan = doc.createElement('span');
  mainBtn.appendChild(iconSpan);
  mainBtn.appendChild(labelSpan);

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'pp-close-btn';
  closeBtn.setAttribute('aria-label', 'Dismiss PaperPal button');
  closeBtn.title = 'Dismiss or hide on this site';
  closeBtn.innerHTML = SVG_CLOSE;

  const confirmRow = doc.createElement('div');
  confirmRow.className = 'pp-confirm-row';
  confirmRow.hidden = true;

  const dismissOnceBtn = doc.createElement('button');
  dismissOnceBtn.type = 'button';
  dismissOnceBtn.className = 'pp-confirm-btn';
  dismissOnceBtn.textContent = 'Dismiss';

  const hideSiteBtn = doc.createElement('button');
  hideSiteBtn.type = 'button';
  hideSiteBtn.className = 'pp-confirm-btn pp-mute';
  hideSiteBtn.textContent = 'Hide on this site';

  confirmRow.appendChild(dismissOnceBtn);
  confirmRow.appendChild(hideSiteBtn);

  const errorToast = doc.createElement('div');
  errorToast.className = 'pp-error-toast';
  errorToast.setAttribute('role', 'alert');
  errorToast.hidden = true;

  pill.appendChild(mainBtn);
  pill.appendChild(closeBtn);
  pill.appendChild(confirmRow);
  root.appendChild(errorToast);
  root.appendChild(pill);
  shadow.appendChild(root);

  let state: 'idle' | 'saving' | 'saved' | 'duplicate' | 'error' = 'idle';
  let openUrl: string | null = null;

  const defaultLabel =
    options.actionKind === 'pdf' ? 'Save PDF to PaperPal' : 'Save article to PaperPal';

  const renderState = (errorMessage?: string) => {
    pill.setAttribute('data-state', state);
    mainBtn.disabled = state === 'saving';

    if (state === 'idle') {
      iconSpan.innerHTML = SVG_BOOK;
      labelSpan.textContent = defaultLabel;
      errorToast.hidden = true;
    } else if (state === 'saving') {
      iconSpan.innerHTML = SVG_SPINNER;
      labelSpan.textContent = 'Saving…';
      errorToast.hidden = true;
    } else if (state === 'saved') {
      iconSpan.innerHTML = SVG_CHECK;
      labelSpan.textContent = 'Saved · Open ↗';
      errorToast.hidden = true;
    } else if (state === 'duplicate') {
      iconSpan.innerHTML = SVG_CHECK;
      labelSpan.textContent = 'In PaperPal · Open ↗';
      errorToast.hidden = true;
    } else if (state === 'error') {
      iconSpan.innerHTML = SVG_ALERT;
      labelSpan.textContent = 'Retry save';
      if (errorMessage) {
        errorToast.textContent = errorMessage;
        errorToast.hidden = false;
      }
    }
  };
  renderState();

  const mediaQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : null;
  const handleMediaChange = () => syncTheme();
  mediaQuery?.addEventListener?.('change', handleMediaChange);

  const unmount = () => {
    mediaQuery?.removeEventListener?.('change', handleMediaChange);
    host.remove();
  };

  mainBtn.addEventListener('click', () => {
    if (openUrl && (state === 'saved' || state === 'duplicate')) {
      window.open(openUrl, '_blank', 'noopener,noreferrer');
      return;
    }
    if (state === 'saving') return;

    state = 'saving';
    renderState();

    const savePromise: Promise<MessageResponse<{ id: number }>> =
      options.actionKind === 'pdf' && options.pdfUrl
        ? (chrome.runtime.sendMessage({
            action: 'savePdf',
            data: {
              pdfUrl: options.pdfUrl,
              title: options.title,
              pageUrl: options.canonicalUrl || options.url,
              author: options.author,
              academic: options.academic,
            },
          }) as Promise<MessageResponse<{ id: number }>>)
        : (chrome.runtime.sendMessage({
            action: 'saveCurrentTabArticle',
          }) as Promise<MessageResponse<{ id: number }>>);

    void savePromise
      .then((response) => {
        if (response?.success && response.data?.id) {
          openUrl = buildItemOpenUrl(
            options.actionKind === 'pdf' ? 'document' : 'article',
            response.data.id
          );
          state = 'saved';
          renderState();
        } else {
          state = 'error';
          renderState(
            response && !response.success ? response.error : 'Could not save to PaperPal.'
          );
        }
      })
      .catch(() => {
        state = 'error';
        renderState('Could not reach PaperPal extension.');
      });
  });

  closeBtn.addEventListener('click', () => {
    mainBtn.hidden = true;
    closeBtn.hidden = true;
    errorToast.hidden = true;
    confirmRow.hidden = false;
  });

  dismissOnceBtn.addEventListener('click', () => {
    unmount();
  });

  hideSiteBtn.addEventListener('click', () => {
    unmount();
    try {
      void chrome.runtime.sendMessage({
        action: 'muteOrigin',
        origin: options.origin,
      });
    } catch {
      // Ignore if context invalidated
    }
  });

  (doc.body || doc.documentElement).appendChild(host);

  return {
    unmount,
    setThemePreference(pref: ThemePreference) {
      currentThemePref = pref;
      syncTheme();
    },
    setDuplicate(match: DuplicateMatchResult) {
      if (state === 'idle') {
        openUrl = buildItemOpenUrl(match.kind, match.id);
        state = 'duplicate';
        renderState();
      }
    },
  };
}

/**
 * Entry point executed at `document_idle` on `http(s)` pages.
 * Exported for unit testing.
 */
export async function initSavePill(
  doc: Document = document,
  url: string = window.location.href
): Promise<MountedPillHandle | null> {
  if (typeof window !== 'undefined' && window !== window.top) return null;

  let origin = '';
  try {
    origin = new URL(url).origin.toLowerCase();
  } catch {
    return null;
  }

  if (isAllowedWebOrigin(origin)) return null;

  // Report citation_pdf_url early so the toolbar badge shows `PDF` even when pill is off
  const citationPdfUrl =
    doc.querySelector('meta[name="citation_pdf_url"]')?.getAttribute('content')?.trim() || null;
  if (citationPdfUrl && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
    try {
      void chrome.runtime.sendMessage({
        action: 'reportTabClassification',
        pageKind: 'academic_paper',
        pdfUrl: citationPdfUrl,
      });
    } catch {
      // Ignore if extension context invalidated
    }
  }

  // Single local storage read — exit immediately with zero DOM impact if inactive
  let stored: Record<string, unknown>;
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
    stored = await chrome.storage.local.get([
      STORAGE_KEYS.TOKEN,
      STORAGE_KEYS.PILL_MODE,
      STORAGE_KEYS.MUTED_ORIGINS,
      STORAGE_KEYS.THEME,
    ]);
  } catch {
    return null;
  }

  const token = stored[STORAGE_KEYS.TOKEN];
  if (typeof token !== 'string' || !token.trim()) return null;

  const mode =
    (stored[STORAGE_KEYS.PILL_MODE] as InPagePillMode | undefined) ?? 'papers_and_articles';
  if (mode === 'off') return null;

  const mutedOrigins = Array.isArray(stored[STORAGE_KEYS.MUTED_ORIGINS])
    ? (stored[STORAGE_KEYS.MUTED_ORIGINS] as string[])
    : [];
  if (mutedOrigins.includes(origin)) return null;

  // Google Scholar: inline "Save PDF" links instead of a floating corner pill
  if (isGoogleScholarUrl(url)) {
    enhanceGoogleScholarResults(doc);
    return null;
  }

  // Fast read-only metadata + prose classification (< 5 ms)
  const meta = extractPageMetadata(doc, url);
  const prose = collectProseSignals(doc);
  const pageKind = classifyPage({
    url,
    contentType: doc.contentType,
    meta: meta.classifierSignals,
    prose,
    excludedOrigins: getAllowedWebOrigins(),
  });

  const actionKind = shouldShowPillForKind(pageKind, Boolean(meta.pdfUrl), mode);
  if (!actionKind) return null;

  const rawTheme = stored[STORAGE_KEYS.THEME];
  const themePreference: ThemePreference = isThemePreference(rawTheme) ? rawTheme : 'system';

  const mounted = mountSavePill({
    actionKind,
    title: meta.title,
    url,
    canonicalUrl: meta.canonicalUrl,
    pdfUrl: meta.pdfUrl,
    author: meta.authorString || undefined,
    academic: meta.academic,
    themePreference,
    origin,
    doc,
  });

  let removeStorageListener: (() => void) | null = null;
  let removeMessageListener: (() => void) | null = null;

  const cleanupAll = () => {
    removeStorageListener?.();
    removeStorageListener = null;
    removeMessageListener?.();
    removeMessageListener = null;
    mounted.unmount();
  };

  // React live if the user disconnects, mutes this site, changes pill mode, or toggles theme
  if (chrome.storage?.onChanged) {
    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.TOKEN] && !changes[STORAGE_KEYS.TOKEN].newValue) {
        cleanupAll();
        return;
      }
      if (changes[STORAGE_KEYS.PILL_MODE]) {
        const nextMode =
          (changes[STORAGE_KEYS.PILL_MODE].newValue as InPagePillMode | undefined) ??
          'papers_and_articles';
        if (!shouldShowPillForKind(pageKind, Boolean(meta.pdfUrl), nextMode)) {
          cleanupAll();
          return;
        }
      }
      if (changes[STORAGE_KEYS.MUTED_ORIGINS]) {
        const nextMuted = Array.isArray(changes[STORAGE_KEYS.MUTED_ORIGINS].newValue)
          ? (changes[STORAGE_KEYS.MUTED_ORIGINS].newValue as string[])
          : [];
        if (nextMuted.includes(origin)) {
          cleanupAll();
          return;
        }
      }
      if (changes[STORAGE_KEYS.THEME]) {
        const nextTheme = changes[STORAGE_KEYS.THEME].newValue;
        mounted.setThemePreference(isThemePreference(nextTheme) ? nextTheme : 'system');
      }
    };
    chrome.storage.onChanged.addListener(handleStorageChange);
    removeStorageListener = () => chrome.storage.onChanged.removeListener(handleStorageChange);
  }

  // React live if the user saves this page from the Side Panel or Alt+Shift+S
  if (chrome.runtime?.onMessage) {
    const handleRuntimeMessage = (message: unknown) => {
      if (
        !message ||
        typeof message !== 'object' ||
        (message as Partial<LibraryUpdatedBroadcast>).type !== 'PAPERPAL_LIBRARY_UPDATED'
      ) {
        return;
      }
      const item = (message as LibraryUpdatedBroadcast).item;
      if (!item || typeof item.id !== 'number') return;
      mounted.setDuplicate({
        kind: item.kind,
        id: item.id,
        title: item.title,
        folder: item.folder,
        matchedBy: 'url',
      });
    };
    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    removeMessageListener = () =>
      chrome.runtime.onMessage?.removeListener?.(handleRuntimeMessage);
  }

  // Non-blocking duplicate lookup against session-cached LibraryIndex
  if (chrome.runtime?.sendMessage) {
    try {
      void (
        chrome.runtime.sendMessage({
          action: 'checkDuplicate',
          data: {
            url,
            canonicalUrl: meta.canonicalUrl,
            pdfUrl: meta.pdfUrl,
            title: meta.title,
            doi: meta.academic?.doi,
            arxivId: meta.academic?.arxivId,
          },
        }) as Promise<MessageResponse<DuplicateMatchResult | null>>
      )
        .then((res) => {
          if (res?.success && res.data) {
            mounted.setDuplicate(res.data);
          }
        })
        .catch(() => {});
    } catch {
      // Ignore duplicate lookup errors
    }
  }

  return {
    ...mounted,
    unmount: cleanupAll,
  };
}

if (
  import.meta.env.MODE !== 'test' &&
  typeof chrome !== 'undefined' &&
  chrome.runtime?.id &&
  typeof document !== 'undefined'
) {
  void initSavePill();
}
