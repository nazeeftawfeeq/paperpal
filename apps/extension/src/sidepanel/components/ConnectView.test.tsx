import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { installChromeMock } from '../../test/chromeMock';
import { CONNECT_URL, WEB_URL } from '../../shared/config';
import type { LibraryIndex, UsageSummary } from '../../shared/types/api';
import type { ExtractedPageData } from '../../shared/types/messages';
import { ConnectView } from './ConnectView';
import SidePanel from '../SidePanel';

const MOCK_INDEX: LibraryIndex = {
  generated_at: '2026-12-05T10:00:00Z',
  folders: [
    {
      id: 10,
      name: 'ML Papers',
      parent: null,
      my_role: 'owner',
      is_shared: false,
      owner_name: 'Nazeef',
      created_at: '2026-12-01T00:00:00Z',
    },
  ],
  documents: [],
  web_clips: [],
};

const MOCK_USAGE: UsageSummary = {
  date: '2026-12-05',
  resets_at: new Date(Date.now() + 3 * 3600 * 1000).toISOString(),
  exempt: false,
  shared_pool: false,
  ai: { enabled: true, reason: null, message: null },
  uploads: { enabled: true, reason: null, message: null },
  quotas: {
    ai_questions: { used: 14, limit: 25, remaining: 11, period: 'day' },
    voice: { used: 0, limit: 15, remaining: 15, period: 'day' },
    clips: { used: 3, limit: 20, remaining: 17, period: 'day' },
    documents: { used: 5, limit: 50, remaining: 45, period: 'total' },
    storage: { used: 12_000_000, limit: 500_000_000, remaining: 488_000_000, period: 'total', unit: 'bytes' },
    ocr_pages: { used: 4, limit: 100, remaining: 96, period: 'total' },
  },
  limits: {
    max_upload_mb: 25,
    max_bulk_files: 50,
    max_bulk_mb: 90,
    max_pages_per_doc: 100,
    max_query_chars: 2000,
    max_voice_seconds: 60,
    max_voice_mb: 1,
  },
};

const MOCK_PAGE: ExtractedPageData = {
  pageKind: 'article',
  url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
  canonicalUrl: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
  title: 'LLM Powered Autonomous Agents',
  content: 'Building agents with LLM as its core controller is a cool concept.',
  contentMarkdown: '# LLM Powered Autonomous Agents\n\nBuilding agents with LLM...',
  excerpt: 'Building agents with LLM as its core controller.',
  readingTimeMinutes: 18,
  selection: '',
  pdfUrl: null,
  metadata: {
    author: 'Lilian Weng',
    siteName: "Lil'Log",
    domain: 'lilianweng.github.io',
    publishedDate: '2023-06-23',
  },
};

describe('ConnectView & SidePanel shell', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    mockChrome = installChromeMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens /connect-extension and supports manual one-time token fallback with revoked notice', async () => {
    const onConnected = vi.fn();
    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      const msg = rawMsg as { action?: string; token?: string };
      if (msg.action === 'connectWithToken') {
        if (msg.token === 'pp_ext_valid123') {
          return {
            success: true,
            data: {
              isAuthenticated: true,
              user: { id: 1, username: 'nazeef', email: 'n@example.com', first_name: 'Nazeef' },
            },
          };
        }
        return { success: false, error: 'Token is invalid or expired.' };
      }
      return { success: true, data: null };
    });

    render(<ConnectView revoked onConnected={onConnected} />);

    expect(screen.getByRole('alert')).toHaveTextContent(/revoked or expired/i);

    fireEvent.click(screen.getByRole('button', { name: /connect paperpal/i }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: CONNECT_URL });

    // Expand manual token fallback
    fireEvent.click(screen.getByRole('button', { name: /paste a one-time token/i }));
    const input = screen.getByLabelText(/one-time extension token/i);

    // Invalid token surfaces error
    fireEvent.change(input, { target: { value: 'pp_ext_bad' } });
    fireEvent.click(screen.getByRole('button', { name: /connect with token/i }));
    expect(await screen.findByText(/token is invalid or expired/i)).toBeInTheDocument();

    // Valid token connects
    fireEvent.change(input, { target: { value: 'pp_ext_valid123' } });
    fireEvent.click(screen.getByRole('button', { name: /connect with token/i }));
    await waitFor(() => {
      expect(onConnected).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'nazeef', first_name: 'Nazeef' })
      );
    });
  });

  it('auto-unlocks SidePanel via chrome.storage.onChanged, renders footer quota & settings, and handles Disconnect', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      { id: 42, url: MOCK_PAGE.url, title: MOCK_PAGE.title, active: true } as chrome.tabs.Tab,
    ]);
    mockChrome.tabs.get.mockResolvedValue({
      id: 42,
      url: MOCK_PAGE.url,
      title: MOCK_PAGE.title,
      active: true,
    } as chrome.tabs.Tab);

    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      const msg = rawMsg as { action?: string };
      switch (msg.action) {
        case 'getAuthStatus':
          return { success: true, data: { isAuthenticated: false, user: null } };
        case 'getLibraryIndex':
          return { success: true, data: MOCK_INDEX };
        case 'getUsage':
          return { success: true, data: MOCK_USAGE };
        case 'extractTab':
          return { success: true, data: MOCK_PAGE };
        case 'consumePendingIntent':
          return { success: true, data: null };
        case 'disconnect':
          await mockChrome.storage.local.remove(['extensionToken', 'user']);
          return { success: true, data: null };
        default:
          return { success: true, data: null };
      }
    });

    await mockChrome.storage.local.set({ mutedOrigins: ['https://example.com'] });

    render(<SidePanel />);

    // Initially disconnected
    expect(await screen.findByRole('button', { name: /connect paperpal/i })).toBeInTheDocument();

    // Simulate /connect-extension writing token + user into chrome.storage.local
    await mockChrome.storage.local.set({
      extensionToken: 'pp_ext_auto123',
      user: { id: 1, username: 'nazeef', email: 'n@example.com', first_name: 'Nazeef' },
    });

    // SidePanel unlocks automatically
    expect(await screen.findByText('LLM Powered Autonomous Agents')).toBeInTheDocument();
    expect(screen.getByText('Nazeef')).toBeInTheDocument();
    expect(await screen.findByText('14/25 AI · 3/20 Articles')).toBeInTheDocument();

    // Library ↗ button in header opens /library
    fireEvent.click(screen.getByRole('button', { name: /^library$/i }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/library` });

    // Follow -> Pinned toggle works
    const followBtn = screen.getByRole('button', { name: /following/i });
    fireEvent.click(followBtn);
    expect(screen.getByRole('button', { name: /pinned/i })).toHaveAttribute('aria-pressed', 'true');

    // Quota popover opens and shows breakdown
    fireEvent.click(screen.getByRole('button', { name: /14\/25 ai/i }));
    expect(screen.getByRole('dialog', { name: /usage and quotas/i })).toBeInTheDocument();
    expect(screen.getByText(/ai questions \(today\)/i)).toBeInTheDocument();

    // Settings popover allows changing pill mode, unmuting a site, and disconnecting
    fireEvent.click(screen.getByRole('button', { name: /extension settings/i }));
    expect(screen.getByRole('dialog', { name: /extension settings/i })).toBeInTheDocument();

    expect(screen.getByLabelText(/academic papers only/i)).toBeChecked();
    fireEvent.click(screen.getByLabelText(/papers & articles/i));
    await waitFor(async () => {
      const stored = await mockChrome.storage.local.get(['inPagePillMode']);
      expect(stored.inPagePillMode).toBe('papers_and_articles');
    });

    fireEvent.click(screen.getByRole('button', { name: /unmute https:\/\/example\.com/i }));
    await waitFor(async () => {
      const stored = await mockChrome.storage.local.get(['mutedOrigins']);
      expect(stored.mutedOrigins).toEqual([]);
    });

    // Disconnect returns to ConnectView without revoked warning
    fireEvent.click(screen.getByRole('button', { name: /disconnect account/i }));
    expect(await screen.findByRole('button', { name: /connect paperpal/i })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('applies pending ask_selection context-menu intent on mount', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      { id: 42, url: MOCK_PAGE.url, title: MOCK_PAGE.title, active: true } as chrome.tabs.Tab,
    ]);
    mockChrome.tabs.get.mockResolvedValue({
      id: 42,
      url: MOCK_PAGE.url,
      title: MOCK_PAGE.title,
      active: true,
    } as chrome.tabs.Tab);

    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      const msg = rawMsg as { action?: string };
      switch (msg.action) {
        case 'getAuthStatus':
          return {
            success: true,
            data: {
              isAuthenticated: true,
              user: { id: 1, username: 'nazeef', email: 'n@example.com', first_name: 'Nazeef' },
            },
          };
        case 'getLibraryIndex':
          return { success: true, data: MOCK_INDEX };
        case 'getUsage':
          return { success: true, data: MOCK_USAGE };
        case 'extractTab':
          return { success: true, data: MOCK_PAGE };
        case 'consumePendingIntent':
          return {
            success: true,
            data: {
              type: 'ask_selection',
              text: 'Tool use extends LLM capabilities',
              tabId: 42,
              createdAt: Date.now(),
            },
          };
        default:
          return { success: true, data: null };
      }
    });

    render(<SidePanel />);

    expect(await screen.findByTestId('quoted-selection-card')).toHaveTextContent(
      'Tool use extends LLM capabilities'
    );
  });

  it('disables capture/Ask cleanly on PaperPal own origin while keeping Library usable', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      {
        id: 99,
        url: `${WEB_URL}/library`,
        title: 'PaperPal — A quieter place to read research',
        active: true,
      } as chrome.tabs.Tab,
    ]);
    mockChrome.tabs.get.mockResolvedValue({
      id: 99,
      url: `${WEB_URL}/library`,
      title: 'PaperPal — A quieter place to read research',
      active: true,
    } as chrome.tabs.Tab);

    const extractCalls: unknown[] = [];
    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      const msg = rawMsg as { action?: string };
      if (msg.action === 'extractTab') extractCalls.push(msg);
      switch (msg.action) {
        case 'getAuthStatus':
          return {
            success: true,
            data: {
              isAuthenticated: true,
              user: { id: 1, username: 'nazeef', email: 'n@example.com', first_name: 'Nazeef' },
            },
          };
        case 'getLibraryIndex':
          return { success: true, data: MOCK_INDEX };
        case 'getUsage':
          return { success: true, data: MOCK_USAGE };
        case 'consumePendingIntent':
          return { success: true, data: null };
        default:
          return { success: true, data: null };
      }
    });

    render(<SidePanel />);

    expect(await screen.findByText(/you’re in paperpal/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save article/i })).not.toBeInTheDocument();
    expect(extractCalls).toHaveLength(0);

    // Library tab remains usable
    fireEvent.click(screen.getByRole('tab', { name: /library/i }));
    expect(screen.getByLabelText(/search your library/i)).toBeInTheDocument();
  });

  it('updates ContextCaptureStrip live to In Library when PAPERPAL_LIBRARY_UPDATED arrives from pill save', async () => {
    const runtimeListeners: Array<(msg: unknown) => void> = [];
    mockChrome.runtime.onMessage.addListener.mockImplementation((fn: (msg: unknown) => void) => {
      runtimeListeners.push(fn);
    });

    mockChrome.tabs.query.mockResolvedValue([
      { id: 42, url: MOCK_PAGE.url, title: MOCK_PAGE.title, active: true } as chrome.tabs.Tab,
    ]);
    mockChrome.tabs.get.mockResolvedValue({
      id: 42,
      url: MOCK_PAGE.url,
      title: MOCK_PAGE.title,
      active: true,
    } as chrome.tabs.Tab);

    let savedInIndex = false;
    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      const msg = rawMsg as { action?: string };
      switch (msg.action) {
        case 'getAuthStatus':
          return {
            success: true,
            data: {
              isAuthenticated: true,
              user: { id: 1, username: 'nazeef', email: 'n@example.com', first_name: 'Nazeef' },
            },
          };
        case 'getLibraryIndex':
          return {
            success: true,
            data: savedInIndex
              ? {
                  ...MOCK_INDEX,
                  web_clips: [
                    {
                      id: 305,
                      url: MOCK_PAGE.url,
                      title: MOCK_PAGE.title,
                      author: 'Lilian Weng',
                      domain: 'lilianweng.github.io',
                      site_name: "Lil'Log",
                      published_date: '2023-06-23',
                      excerpt: MOCK_PAGE.excerpt,
                      reading_time_minutes: 18,
                      folder: null,
                      created_at: '2026-12-05T12:00:00Z',
                      my_role: 'owner',
                      is_shared: false,
                      owner_name: 'Nazeef',
                      processing_status: 'pending',
                      has_embeddings: false,
                    },
                  ],
                }
              : MOCK_INDEX,
          };
        case 'getUsage':
          return { success: true, data: MOCK_USAGE };
        case 'extractTab':
          return { success: true, data: MOCK_PAGE };
        case 'consumePendingIntent':
          return { success: true, data: null };
        default:
          return { success: true, data: null };
      }
    });

    render(<SidePanel />);

    expect(await screen.findByRole('button', { name: /save article/i })).toBeInTheDocument();

    // Simulate save from in-page pill -> background broadcasts PAPERPAL_LIBRARY_UPDATED
    savedInIndex = true;
    for (const listener of runtimeListeners) {
      listener({
        type: 'PAPERPAL_LIBRARY_UPDATED',
        item: {
          kind: 'article',
          id: 305,
          title: MOCK_PAGE.title,
          folder: null,
          url: MOCK_PAGE.url,
          tabId: 42,
        },
      });
    }

    expect(await screen.findByRole('button', { name: /open in paperpal/i })).toBeInTheDocument();
    expect(screen.getByText('In Library')).toBeInTheDocument();
  });

  it('switches to the requested tab when switch_tab intent arrives from the Popup', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      { id: 42, url: MOCK_PAGE.url, title: MOCK_PAGE.title, active: true } as chrome.tabs.Tab,
    ]);
    mockChrome.tabs.get.mockResolvedValue({
      id: 42,
      url: MOCK_PAGE.url,
      title: MOCK_PAGE.title,
      active: true,
    } as chrome.tabs.Tab);

    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      const msg = rawMsg as { action?: string };
      switch (msg.action) {
        case 'getAuthStatus':
          return {
            success: true,
            data: {
              isAuthenticated: true,
              user: { id: 1, username: 'nazeef', email: 'n@example.com', first_name: 'Nazeef' },
            },
          };
        case 'getLibraryIndex':
          return { success: true, data: MOCK_INDEX };
        case 'getUsage':
          return { success: true, data: MOCK_USAGE };
        case 'extractTab':
          return { success: true, data: MOCK_PAGE };
        case 'consumePendingIntent':
          return {
            success: true,
            data: {
              type: 'switch_tab',
              tab: 'library',
              tabId: 42,
              createdAt: Date.now(),
            },
          };
        default:
          return { success: true, data: null };
      }
    });

    render(<SidePanel />);

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /library/i })).toHaveAttribute('aria-selected', 'true');
    });
    expect(screen.getByLabelText(/search your library/i)).toBeInTheDocument();
  });
});
