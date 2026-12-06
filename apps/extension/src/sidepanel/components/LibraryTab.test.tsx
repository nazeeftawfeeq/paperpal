import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { installChromeMock } from '../../test/chromeMock';
import { libraryApi } from '../../shared/api/client';
import { WEB_URL } from '../../shared/config';
import type { LibraryIndex } from '../../shared/types/api';
import type { ExtractedPageData } from '../../shared/types/messages';
import { LibraryTab } from './LibraryTab';

const MOCK_INDEX: LibraryIndex = {
  generated_at: '2026-12-05T10:00:00Z',
  folders: [
    {
      id: 1,
      name: 'World Models',
      parent: null,
      my_role: 'owner',
      is_shared: false,
      owner_name: 'Nazeef',
      created_at: '2026-12-01T00:00:00Z',
    },
  ],
  documents: [
    {
      id: 101,
      title: 'gamengen.pdf',
      extracted_title: 'Diffusion Models Are Real-Time Game Engines',
      author: 'Dani Valevski',
      publication_year: 2024,
      journal: 'arXiv',
      doi: '10.48550/arXiv.2408.14837',
      url: 'https://arxiv.org/abs/2408.14837',
      folder: 1,
      created_at: '2026-12-04T12:00:00Z',
      updated_at: '2026-12-04T12:00:00Z',
      my_role: 'owner',
      is_shared: false,
      owner_name: 'Nazeef',
      processing_status: 'completed',
      ai_skipped: false,
      processing_error: '',
      page_count: 14,
      size_bytes: 2_500_000,
      last_read_at: '2026-12-05T09:00:00Z',
      last_read_page: 6,
      annotation_count: 3,
      has_note: true,
    },
  ],
  web_clips: [
    {
      id: 202,
      url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
      title: 'LLM Powered Autonomous Agents',
      author: 'Lilian Weng',
      domain: 'lilianweng.github.io',
      site_name: "Lil'Log",
      published_date: '2023-06-23',
      excerpt: 'Building agents with LLM as its core controller.',
      reading_time_minutes: 18,
      folder: 1,
      created_at: '2026-12-05T08:00:00Z',
      my_role: 'owner',
      is_shared: false,
      owner_name: 'Nazeef',
      processing_status: 'completed',
      has_embeddings: true,
    },
  ],
};

const CURRENT_PAGE: ExtractedPageData = {
  pageKind: 'article',
  url: 'https://example.com/world-simulators',
  canonicalUrl: 'https://example.com/world-simulators',
  title: 'Interactive Neural World Simulators',
  content: 'Neural world models predict future frames.',
  contentMarkdown: '',
  excerpt: 'Neural world models predict future frames conditioned on actions.',
  readingTimeMinutes: 6,
  selection: '',
  pdfUrl: null,
  metadata: { domain: 'example.com' },
};

describe('LibraryTab', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    mockChrome = installChromeMock();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders Continue Reading (?page=N), filters instantaneously at $0 AI cost, and copies paper citation', async () => {
    const semanticSpy = vi.spyOn(libraryApi, 'searchDocuments');
    const citeSpy = vi.spyOn(libraryApi, 'getDocumentCitation').mockResolvedValue({
      citation: 'Valevski, D. (2024). Diffusion Models Are Real-Time Game Engines.',
      style: 'apa',
    });

    render(
      <LibraryTab
        index={MOCK_INDEX}
        loadingIndex={false}
        indexError={null}
        folderNameById={new Map([[1, 'World Models']])}
        onRefreshIndex={vi.fn()}
        pageData={CURRENT_PAGE}
        restricted={false}
        externalSearch={null}
      />
    );

    // Continue Reading shows progress and opens at ?page=6
    expect(screen.getByText('Continue Reading')).toBeInTheDocument();
    expect(screen.getByText('Page 6 / 14')).toBeInTheDocument();
    expect(screen.queryByText(/web clip/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByText('Diffusion Models Are Real-Time Game Engines')[0]);
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/101?page=6` });

    // Quick copy citation button fetches document citation & copies to clipboard
    const copyBtns = screen.getAllByRole('button', {
      name: /copy citation for diffusion models are real-time game engines/i,
    });
    fireEvent.click(copyBtns[0]);
    await waitFor(() => {
      expect(citeSpy).toHaveBeenCalledWith(101, 'apa');
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        'Valevski, D. (2024). Diffusion Models Are Real-Time Game Engines.'
      );
    });

    // Instant local filter — zero semantic API calls
    const searchInput = screen.getByLabelText(/search your library/i);
    fireEvent.change(searchInput, { target: { value: 'autonomous' } });
    expect(screen.getByText('1 instant match')).toBeInTheDocument();
    expect(screen.getByText('LLM Powered Autonomous Agents')).toBeInTheDocument();
    expect(semanticSpy).not.toHaveBeenCalled();

    // Clicking article opens /article/202
    fireEvent.click(screen.getByText('LLM Powered Autonomous Agents'));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/article/202` });
  });

  it('runs Semantic search on Enter and Find related items on demand with ?page=N and /article/:id links', async () => {
    const semanticSpy = vi.spyOn(libraryApi, 'searchDocuments').mockResolvedValue({
      count: 2,
      documents: [
        {
          id: 101,
          title: 'gamengen.pdf',
          extracted_title: 'Diffusion Models Are Real-Time Game Engines',
          author: 'Dani Valevski',
          created_at: '2026-12-04T12:00:00Z',
          similarity_score: 0.92,
          best_page: 4,
          matching_chunks: [{ text: 'GameNGen simulates DOOM at 20 FPS.' }],
        },
      ],
      web_clips: [
        {
          web_clip: {
            id: 202,
            title: 'LLM Powered Autonomous Agents',
            url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
            author: 'Lilian Weng',
            domain: 'lilianweng.github.io',
            site_name: "Lil'Log",
            created_at: '2026-12-05T08:00:00Z',
          },
          similarity_score: 0.78,
          matching_chunks: [{ text: 'Autonomous agents plan trajectories.' }],
        },
      ],
    });

    render(
      <LibraryTab
        index={MOCK_INDEX}
        loadingIndex={false}
        indexError={null}
        folderNameById={new Map([[1, 'World Models']])}
        onRefreshIndex={vi.fn()}
        pageData={CURRENT_PAGE}
        restricted={false}
        externalSearch={null}
      />
    );

    // On-demand "Find related items in my library"
    fireEvent.click(screen.getByRole('button', { name: /find related items in my library/i }));
    await waitFor(() => expect(semanticSpy).toHaveBeenCalledTimes(1));
    expect(semanticSpy.mock.calls[0][0]).toContain('Interactive Neural World Simulators');

    expect(await screen.findByText('Strong match')).toBeInTheDocument();
    expect(screen.getByText('Good match')).toBeInTheDocument();
    // Backend semantic_search returns 0-based best_page (4 -> page 5).
    expect(screen.getByText('p. 5')).toBeInTheDocument();

    // Clicking semantic paper jumps to ?page=5
    fireEvent.click(screen.getByText('Diffusion Models Are Real-Time Game Engines'));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/101?page=5` });

    // Clicking semantic article opens /article/202, external icon opens original URL
    fireEvent.click(screen.getByText('LLM Powered Autonomous Agents'));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/article/202` });

    fireEvent.click(
      screen.getByRole('button', { name: /open original url for llm powered autonomous agents/i })
    );
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({
      url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
    });

    // Explicit query highlights matching terms in title/excerpt
    const input = screen.getByLabelText('Search your library');
    fireEvent.change(input, { target: { value: 'GameNGen' } });
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => expect(semanticSpy).toHaveBeenCalledTimes(2));
    const marks = document.querySelectorAll('mark');
    expect(Array.from(marks).map((m) => m.textContent)).toContain('GameNGen');
  });
});
