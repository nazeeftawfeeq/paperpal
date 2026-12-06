import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { installChromeMock } from '../../test/chromeMock';
import { WEB_URL } from '../../shared/config';
import * as pdfUpload from '../../shared/api/pdfUpload';
import type { ExtractedPageData } from '../../shared/types/messages';
import { buildOwnedFolderOptions } from '../hooks/useLibraryIndex';
import { ContextCaptureStrip } from './ContextCaptureStrip';

const ARXIV_PAGE: ExtractedPageData = {
  pageKind: 'academic_paper',
  url: 'https://arxiv.org/abs/2408.14837',
  canonicalUrl: 'https://arxiv.org/abs/2408.14837',
  title: 'Diffusion Models Are Real-Time Game Engines',
  content: 'We present GameNGen...',
  contentMarkdown: '# Diffusion Models Are Real-Time Game Engines',
  excerpt: 'We present GameNGen, the first game engine powered entirely by a neural model.',
  readingTimeMinutes: 5,
  selection: '',
  pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
  metadata: {
    author: 'Dani Valevski, Yaniv Leviathan',
    domain: 'arxiv.org',
    publishedDate: '2024-08-27',
  },
  academic: {
    arxivId: '2408.14837',
    authors: ['Dani Valevski', 'Yaniv Leviathan'],
    publicationYear: 2024,
    pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
  },
};

const DIRECT_PDF_PAGE: ExtractedPageData = {
  pageKind: 'direct_pdf',
  url: 'https://arxiv.org/pdf/2408.14837.pdf',
  canonicalUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
  title: '2408.14837',
  content: '',
  contentMarkdown: '',
  excerpt: '',
  readingTimeMinutes: 0,
  selection: '',
  pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
  metadata: { domain: 'arxiv.org' },
  academic: { arxivId: '2408.14837', pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf' },
};

const FOLDERS = buildOwnedFolderOptions([
  {
    id: 1,
    name: 'Research',
    parent: null,
    my_role: 'owner',
    is_shared: false,
    owner_name: 'Nazeef',
    created_at: null,
  },
  {
    id: 2,
    name: 'World Models',
    parent: 1,
    my_role: 'owner',
    is_shared: false,
    owner_name: 'Nazeef',
    created_at: null,
  },
  {
    id: 3,
    name: 'Shared Folder',
    parent: null,
    my_role: 'viewer',
    is_shared: true,
    owner_name: 'Alice',
    created_at: null,
  },
]);

describe('ContextCaptureStrip', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    mockChrome = installChromeMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows Paper PDF badge, owned folder hierarchy, saves PDF, and exposes Open ↗ from metadata stage', async () => {
    const onFolderChange = vi.fn();
    const onRefreshLibraryAndUsage = vi.fn(async () => undefined);

    mockChrome.runtime.sendMessage.mockResolvedValueOnce({
      success: true,
      data: { id: 99, title: ARXIV_PAGE.title, processing_status: 'extracting' },
    });

    vi.spyOn(pdfUpload, 'pollDocumentProcessing').mockImplementation(async (_id, opts) => {
      const metaStatus = {
        id: 99,
        processing_status: 'metadata',
        processing_error: '',
        ai_skipped: false,
      };
      opts?.onStatus?.(metaStatus);
      return metaStatus;
    });

    render(
      <ContextCaptureStrip
        tabId={7}
        pageData={ARXIV_PAGE}
        tabTitle={ARXIV_PAGE.title}
        tabUrl={ARXIV_PAGE.url}
        loading={false}
        restricted={false}
        extractError={null}
        duplicate={null}
        folderOptions={FOLDERS}
        folderNameById={new Map([[1, 'Research'], [2, 'World Models']])}
        selectedFolderId={null}
        onFolderChange={onFolderChange}
        usage={null}
        saveTriggerSeq={0}
        onRefreshTab={vi.fn()}
        onRefreshLibraryAndUsage={onRefreshLibraryAndUsage}
      />
    );

    expect(screen.getByText('Paper PDF')).toBeInTheDocument();
    expect(screen.getByText('arxiv.org · 2408.14837')).toBeInTheDocument();
    expect(screen.getByText(ARXIV_PAGE.title)).toBeInTheDocument();

    // Open collapsible folder picker: owned folders included, shared viewer folder excluded
    fireEvent.click(screen.getByRole('button', { name: /save to folder/i }));
    const select = screen.getByLabelText(/^save to folder$/i);
    expect(select).toHaveTextContent('My Library (Root)');
    expect(select).toHaveTextContent('Research');
    expect(select).toHaveTextContent('World Models');
    expect(select).not.toHaveTextContent('Shared Folder');

    // Never auto-saves on mount
    expect(mockChrome.runtime.sendMessage).not.toHaveBeenCalled();

    fireEvent.change(select, { target: { value: '2' } });
    expect(onFolderChange).toHaveBeenCalledWith(2);

    // Click Save PDF
    fireEvent.click(screen.getByRole('button', { name: /save pdf/i }));

    expect(await screen.findByText(/extracting metadata/i)).toBeInTheDocument();
    const openBtn = screen.getByRole('button', { name: /^open$/i });
    fireEvent.click(openBtn);
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/99` });
  });

  it('shows Import PDF for direct PDF tabs and actionable Open PDF tab link on paywall/not_pdf error', async () => {
    mockChrome.runtime.sendMessage.mockResolvedValueOnce({
      success: false,
      code: 'not_pdf',
      error: "Couldn't download PDF directly — open the PDF tab first and click Import PDF.",
    });

    render(
      <ContextCaptureStrip
        tabId={8}
        pageData={DIRECT_PDF_PAGE}
        tabTitle="2408.14837"
        tabUrl={DIRECT_PDF_PAGE.url}
        loading={false}
        restricted={false}
        extractError={null}
        duplicate={null}
        folderOptions={FOLDERS}
        folderNameById={new Map()}
        selectedFolderId={null}
        onFolderChange={vi.fn()}
        usage={null}
        saveTriggerSeq={0}
        onRefreshTab={vi.fn()}
        onRefreshLibraryAndUsage={vi.fn(async () => undefined)}
      />
    );

    expect(screen.getByText('Open PDF')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /import pdf/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/open the pdf tab first/i);
    fireEvent.click(screen.getByRole('button', { name: /open pdf tab/i }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: DIRECT_PDF_PAGE.pdfUrl });
  });

  it('shows In Library badge and Open in PaperPal ↗ when matched as duplicate, and disables capture on restricted pages', () => {
    const { rerender } = render(
      <ContextCaptureStrip
        tabId={9}
        pageData={ARXIV_PAGE}
        tabTitle={ARXIV_PAGE.title}
        tabUrl={ARXIV_PAGE.url}
        loading={false}
        restricted={false}
        extractError={null}
        duplicate={{ kind: 'article', id: 55, title: ARXIV_PAGE.title, folder: 1, matchedBy: 'url' }}
        folderOptions={FOLDERS}
        folderNameById={new Map([[1, 'Research']])}
        selectedFolderId={null}
        onFolderChange={vi.fn()}
        usage={null}
        saveTriggerSeq={0}
        onRefreshTab={vi.fn()}
        onRefreshLibraryAndUsage={vi.fn(async () => undefined)}
      />
    );

    expect(screen.getByText('In Library')).toBeInTheDocument();
    expect(screen.getByText('Research')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /open in paperpal/i }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/article/55` });

    // Restricted page
    rerender(
      <ContextCaptureStrip
        tabId={10}
        pageData={null}
        tabTitle="Extensions"
        tabUrl="chrome://extensions"
        loading={false}
        restricted={true}
        extractError={null}
        duplicate={null}
        folderOptions={FOLDERS}
        folderNameById={new Map()}
        selectedFolderId={null}
        onFolderChange={vi.fn()}
        usage={null}
        saveTriggerSeq={0}
        onRefreshTab={vi.fn()}
        onRefreshLibraryAndUsage={vi.fn(async () => undefined)}
      />
    );

    expect(screen.getByText('Unsupported page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });
});
