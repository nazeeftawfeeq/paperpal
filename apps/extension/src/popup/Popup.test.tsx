import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { installChromeMock } from '../test/chromeMock';
import { WEB_URL } from '../shared/config';
import * as pdfUpload from '../shared/api/pdfUpload';
import type { LibraryIndex, UsageSummary } from '../shared/types/api';
import type { ExtractedPageData } from '../shared/types/messages';
import Popup from './Popup';

const MOCK_INDEX: LibraryIndex = {
  generated_at: '2026-12-06T10:00:00Z',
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
    {
      id: 11,
      name: 'World Models',
      parent: 10,
      my_role: 'owner',
      is_shared: false,
      owner_name: 'Nazeef',
      created_at: '2026-12-02T00:00:00Z',
    },
  ],
  documents: [],
  web_clips: [],
};

const MOCK_USAGE: UsageSummary = {
  date: '2026-12-06',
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

const NATURE_PAPER: ExtractedPageData = {
  pageKind: 'academic_paper',
  url: 'https://www.nature.com/articles/s41586-021-03819-2',
  canonicalUrl: 'https://www.nature.com/articles/s41586-021-03819-2',
  title: 'Highly accurate protein structure prediction with AlphaFold',
  content: 'Proteins are essential to life, and understanding their structure can facilitate a mechanistic understanding of their function. '.repeat(
    4
  ),
  contentMarkdown: '# Highly accurate protein structure prediction with AlphaFold',
  excerpt: 'Proteins are essential to life.',
  readingTimeMinutes: 12,
  selection: '',
  pdfUrl: 'https://www.nature.com/articles/s41586-021-03819-2.pdf',
  metadata: {
    author: 'John Jumper, Richard Evans',
    domain: 'nature.com',
    publishedDate: '2021-07-15',
  },
  academic: {
    doi: '10.1038/s41586-021-03819-2',
    authors: ['John Jumper', 'Richard Evans'],
    journal: 'Nature',
    publicationYear: 2021,
    pdfUrl: 'https://www.nature.com/articles/s41586-021-03819-2.pdf',
  },
};

describe('Smart Capture Popup', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;
  let closeSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mockChrome = installChromeMock();
    mockChrome.windows.getCurrent.mockResolvedValue({ id: 77 });
    closeSpy = vi.spyOn(window, 'close').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders compact ConnectView when disconnected', async () => {
    mockChrome.runtime.sendMessage.mockResolvedValueOnce({
      success: true,
      data: { isAuthenticated: false, user: null },
    });

    render(<Popup />);

    expect(await screen.findByRole('button', { name: /connect paperpal/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /paste a one-time token/i })).toBeInTheDocument();
  });

  it('renders PaperPal status card with quota, settings, and synchronous Side Panel launcher on PaperPal pages', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      { id: 1, url: `${WEB_URL}/library`, title: 'PaperPal', active: true } as chrome.tabs.Tab,
    ]);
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
        default:
          return { success: true, data: null };
      }
    });

    render(<Popup />);

    expect(await screen.findByText('Nazeef')).toBeInTheDocument();
    expect(await screen.findByText('14/25 AI · 3/20 Articles')).toBeInTheDocument();

    // Open Side Panel calls chrome.sidePanel.open synchronously before any await
    fireEvent.click(screen.getByRole('button', { name: /open side panel/i }));
    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 77 });
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalled();
    });
  });

  it('captures PDF with Unpaywall OA attribution, supports inline + New folder, and moves saved item with unshare confirmation', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      { id: 9, url: NATURE_PAPER.url, title: NATURE_PAPER.title, active: true } as chrome.tabs.Tab,
    ]);

    let currentIndex = MOCK_INDEX;
    const sentMessages: unknown[] = [];

    mockChrome.runtime.sendMessage.mockImplementation(async (rawMsg: unknown) => {
      sentMessages.push(rawMsg);
      const msg = rawMsg as { action?: string; name?: string; confirmUnshare?: boolean; folderId?: number | null };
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
          return { success: true, data: currentIndex };
        case 'getUsage':
          return { success: true, data: MOCK_USAGE };
        case 'extractTab':
          return { success: true, data: NATURE_PAPER };
        case 'createFolder':
          currentIndex = {
            ...currentIndex,
            folders: [
              ...currentIndex.folders,
              {
                id: 99,
                name: msg.name || 'Proteins',
                parent: null,
                my_role: 'owner',
                is_shared: false,
                owner_name: 'Nazeef',
                created_at: '2026-12-06T11:00:00Z',
              },
            ],
          };
          return { success: true, data: { id: 99, name: msg.name || 'Proteins', parent: null } };
        case 'savePdf':
          return {
            success: true,
            data: {
              id: 501,
              title: NATURE_PAPER.title,
              processing_status: 'completed',
              folder: 99,
              oa_source: 'PubMed Central',
            },
          };
        case 'moveItem':
          if (!msg.confirmUnshare) {
            return {
              success: false,
              code: 'requires_confirmation',
              error: 'Moving this paper removes sharing with 1 collaborator.',
            };
          }
          return {
            success: true,
            data: { id: 501, kind: 'document', folder: msg.folderId, folder_name: 'ML Papers' },
          };
        default:
          return { success: true, data: null };
      }
    });

    vi.spyOn(pdfUpload, 'pollDocumentProcessing').mockResolvedValue(null);

    render(<Popup />);

    expect(await screen.findByText(NATURE_PAPER.title)).toBeInTheDocument();
    expect(screen.getByText('Paper PDF')).toBeInTheDocument();

    // Create a new folder inline
    fireEvent.click(screen.getByRole('button', { name: /^new folder$/i }));
    const folderInput = screen.getByLabelText(/new folder name/i);
    fireEvent.change(folderInput, { target: { value: 'Proteins' } });
    fireEvent.submit(folderInput.closest('form')!);

    await waitFor(() => {
      const select = screen.getByLabelText(/save to folder/i) as HTMLSelectElement;
      expect(select.value).toBe('99');
    });

    // Save PDF -> displays Unpaywall OA attribution and switches CTA to Open in PaperPal
    fireEvent.click(screen.getByRole('button', { name: /save pdf/i }));
    expect(await screen.findByText(/saved open access copy from pubmed central/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /open in paperpal/i })).toBeInTheDocument();

    // Post-save folder move triggers inline unshare confirmation, then succeeds on confirm
    const moveSelect = screen.getByLabelText(/move to folder/i);
    fireEvent.change(moveSelect, { target: { value: '10' } });
    expect(await screen.findByText(/removes sharing with 1 collaborator/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /move & unshare/i }));
    await waitFor(() => {
      expect(sentMessages).toContainEqual(
        expect.objectContaining({
          action: 'moveItem',
          kind: 'document',
          id: 501,
          folderId: 10,
          confirmUnshare: true,
        })
      );
    });
  });

  it('offers Save page as Article fallback on paywalled not_pdf, copies APA on 1-click Cite, and launches Side Panel synchronously', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    mockChrome.tabs.query.mockResolvedValue([
      { id: 15, url: NATURE_PAPER.url, title: NATURE_PAPER.title, active: true } as chrome.tabs.Tab,
    ]);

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
          return { success: true, data: NATURE_PAPER };
        case 'savePdf':
          return {
            success: false,
            code: 'not_pdf',
            oaChecked: true,
            error: 'Publisher PDF is paywalled and no Open Access copy was found.',
          };
        case 'saveArticle':
          return {
            success: true,
            data: { id: 702, title: NATURE_PAPER.title, processing_status: 'completed', folder: null },
          };
        default:
          return { success: true, data: null };
      }
    });

    render(<Popup />);
    expect(await screen.findByText(NATURE_PAPER.title)).toBeInTheDocument();

    // 1-click Cite copies APA citation
    fireEvent.click(screen.getByRole('button', { name: /^cite$/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Jumper, J., & Evans, R.'));
    });
    expect(await screen.findByText('Copied')).toBeInTheDocument();

    // Paywalled PDF -> Save page as Article fallback
    fireEvent.click(screen.getByRole('button', { name: /save pdf/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/no open access copy was found/i);
    expect(screen.getByRole('button', { name: /open pdf tab/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /save page as article/i }));
    expect(await screen.findByRole('button', { name: /open in paperpal/i })).toBeInTheDocument();

    // Clicking Ask AI opens Side Panel synchronously and stores switch_tab intent
    fireEvent.click(screen.getByRole('button', { name: /ask ai/i }));
    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 77 });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'setPendingIntent',
        intent: expect.objectContaining({ type: 'switch_tab', tab: 'ask', tabId: 15 }),
      })
    );
    await waitFor(() => {
      expect(closeSpy).toHaveBeenCalled();
    });
  });

  it('shows Search Library and Side Panel actions on restricted browser pages', async () => {
    mockChrome.tabs.query.mockResolvedValue([
      { id: 20, url: 'chrome://extensions', title: 'Extensions', active: true } as chrome.tabs.Tab,
    ]);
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
        default:
          return { success: true, data: null };
      }
    });

    render(<Popup />);

    expect(await screen.findByText(/unsupported page/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /search library/i }));
    expect(mockChrome.sidePanel.open).toHaveBeenCalledWith({ windowId: 77 });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'setPendingIntent',
        intent: expect.objectContaining({ type: 'switch_tab', tab: 'library' }),
      })
    );
  });
});
