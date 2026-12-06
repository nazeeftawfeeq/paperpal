import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { installChromeMock } from '../../test/chromeMock';
import * as sse from '../../shared/api/sse';
import { ApiError, libraryApi } from '../../shared/api/client';
import { WEB_URL } from '../../shared/config';
import type {
  AskDocumentPayload,
  ChatWithContentPayload,
  LibraryIndex,
  WebClip,
} from '../../shared/types/api';
import type { ExtractedPageData } from '../../shared/types/messages';
import { AskTab } from './AskTab';

const BLOG_PAGE: ExtractedPageData = {
  pageKind: 'article',
  url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
  canonicalUrl: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
  title: 'LLM Powered Autonomous Agents',
  content: 'Planning, memory, and tool use are key components of autonomous agents.',
  contentMarkdown: '# LLM Powered Autonomous Agents',
  excerpt: 'Planning, memory, and tool use.',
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

const ARXIV_ABSTRACT_PAGE: ExtractedPageData = {
  pageKind: 'academic_paper',
  url: 'https://arxiv.org/abs/2408.14837',
  canonicalUrl: 'https://arxiv.org/abs/2408.14837',
  title: 'Diffusion Models Are Real-Time Game Engines',
  content:
    'We present GameNGen, the first game engine powered entirely by a neural model that enables real-time interaction with a complex environment over long trajectories at high quality.',
  contentMarkdown: '# Diffusion Models Are Real-Time Game Engines',
  excerpt: 'GameNGen is a neural game engine.',
  readingTimeMinutes: 3,
  selection: '',
  pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
  academic: {
    arxivId: '2408.14837',
    doi: '10.48550/arXiv.2408.14837',
    authors: ['Dani Valevski', 'Yaniv Leviathan'],
    publicationYear: 2024,
  },
  metadata: {
    author: 'Dani Valevski',
    domain: 'arxiv.org',
  },
};

const WILEY_PDF_WRAPPER_PAGE: ExtractedPageData = {
  pageKind: 'academic_paper',
  url: 'https://ietresearch.onlinelibrary.wiley.com/doi/pdf/10.1049/htl2.12039',
  canonicalUrl: 'https://ietresearch.onlinelibrary.wiley.com/doi/pdf/10.1049/htl2.12039',
  title: 'Diabetes prediction using machine learning',
  content: '',
  contentMarkdown: '',
  excerpt: '',
  readingTimeMinutes: 0,
  selection: '',
  pdfUrl: 'https://ietresearch.onlinelibrary.wiley.com/doi/pdfdirect/10.1049/htl2.12039',
  metadata: { domain: 'ietresearch.onlinelibrary.wiley.com' },
};

function makeLibraryIndexWithDoc(
  id: number,
  processingStatus = 'completed',
  aiSkipped = false
): LibraryIndex {
  return {
    generated_at: null,
    folders: [],
    documents: [
      {
        id,
        title: 'GameNGen',
        extracted_title: 'Diffusion Models Are Real-Time Game Engines',
        author: 'Dani Valevski',
        publication_year: 2024,
        journal: '',
        doi: '10.48550/arXiv.2408.14837',
        url: 'https://arxiv.org/abs/2408.14837',
        folder: null,
        created_at: '2026-12-06T08:00:00Z',
        updated_at: '2026-12-06T08:00:00Z',
        my_role: 'owner',
        is_shared: false,
        owner_name: 'Nazeef',
        processing_status: processingStatus,
        ai_skipped: aiSkipped,
        processing_error: '',
        page_count: 14,
        size_bytes: 2_000_000,
        last_read_at: null,
        last_read_page: null,
        annotation_count: 0,
        has_note: false,
      },
    ],
    web_clips: [],
  };
}

describe('AskTab', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    mockChrome = installChromeMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('streams ephemeral Markdown answers with qualitative match pills, inline history, Retry, and local Clear', async () => {
    const payloads: ChatWithContentPayload[] = [];
    const onRefreshUsage = vi.fn(async () => undefined);

    vi.spyOn(sse, 'streamChatWithContent').mockImplementation(async (payload, { onEvent }) => {
      payloads.push(payload);
      onEvent({
        type: 'related',
        web_clip_id: null,
        is_new_clip: false,
        related_documents: [
          {
            id: 42,
            title: 'ReAct: Synergizing Reasoning and Acting',
            similarity_score: 0.89,
            best_page: 5,
            excerpt: 'Interleaving reasoning traces and task-specific actions.',
          },
          {
            id: 43,
            title: 'Reflexion Agents',
            similarity_score: 0.68,
            best_page: 2,
            excerpt: 'Verbal reinforcement learning.',
          },
        ],
      });
      onEvent({ type: 'delta', text: '**Key components**: ' });
      onEvent({ type: 'delta', text: 'planning and memory.' });
      onEvent({
        type: 'done',
        conversation_id: null,
        web_clip_id: null,
        is_new_clip: false,
        related_documents: [
          {
            id: 42,
            title: 'ReAct: Synergizing Reasoning and Acting',
            similarity_score: 0.89,
            best_page: 5,
            excerpt: 'Interleaving reasoning traces and task-specific actions.',
          },
          {
            id: 43,
            title: 'Reflexion Agents',
            similarity_score: 0.68,
            best_page: 2,
            excerpt: 'Verbal reinforcement learning.',
          },
        ],
        ai_response: '**Key components**: planning and memory.',
      });
    });

    const clipSpy = vi.spyOn(libraryApi, 'clipFromWeb');
    const clearSpy = vi.spyOn(libraryApi, 'clearConversation');

    render(
      <AskTab
        pageData={BLOG_PAGE}
        loadingPage={false}
        restricted={false}
        duplicate={null}
        libraryIndex={null}
        savedClipOverride={null}
        quote={null}
        onSetQuote={vi.fn()}
        fetchCurrentSelection={vi.fn(async () => '')}
        usage={null}
        onRefreshUsage={onRefreshUsage}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={vi.fn()}
      />
    );

    // Never creates a clip on mount
    expect(clipSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/temporary chat/i)).toBeInTheDocument();

    // Library pill switch defaults to on and toggles cleanly
    const librarySwitch = screen.getByRole('switch', { name: /cross-check with my library/i });
    expect(librarySwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(librarySwitch);
    expect(librarySwitch).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(librarySwitch);
    expect(librarySwitch).toHaveAttribute('aria-checked', 'true');

    // Click blog starter chip
    fireEvent.click(screen.getByRole('button', { name: 'Key takeaways' }));

    expect(await screen.findByText(/planning and memory\./i)).toBeInTheDocument();
    expect(payloads[0]).toMatchObject({
      save_clip: false,
      query: 'Key takeaways',
      include_library: true,
    });

    // Qualitative match pills replace raw percentages
    expect(screen.getByText('Strong match')).toBeInTheDocument();
    expect(screen.getByText('Good match')).toBeInTheDocument();
    expect(screen.queryByText('89%')).not.toBeInTheDocument();
    expect(screen.queryByText('68%')).not.toBeInTheDocument();

    // Related library paper links directly to ?page=5
    fireEvent.click(screen.getByText('ReAct: Synergizing Reasoning and Acting'));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/42?page=5` });

    // Follow-up passes prior turn in inline `history`
    const textarea = screen.getByLabelText(/ask about this page/i);
    fireEvent.change(textarea, { target: { value: 'Tell me more about memory' } });
    fireEvent.click(screen.getByRole('button', { name: /send question/i }));

    await waitFor(() => expect(payloads).toHaveLength(2));
    expect(payloads[1].save_clip).toBe(false);
    expect(payloads[1].history).toEqual([
      {
        user_question: 'Key takeaways',
        ai_response: '**Key components**: planning and memory.',
      },
    ]);

    // Retry re-submits the question
    const retryButtons = screen.getAllByRole('button', { name: /retry/i });
    fireEvent.click(retryButtons[retryButtons.length - 1]);
    await waitFor(() => expect(payloads).toHaveLength(3));
    expect(payloads[2].query).toBe('Tell me more about memory');

    // Clear conversation clears ephemeral history locally without hitting the server
    fireEvent.click(screen.getByRole('button', { name: /clear conversation/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm clear/i }));
    expect(clearSpy).not.toHaveBeenCalled();
    expect(screen.queryByText('Tell me more about memory')).not.toBeInTheDocument();
    expect(onRefreshUsage).toHaveBeenCalled();
  });

  it('supports Stop generating (aborts active stream with Stopped indicator) and quoted selection card', async () => {
    let capturedSignal: AbortSignal | undefined;
    const onSetQuote = vi.fn();

    vi.spyOn(sse, 'streamChatWithContent').mockImplementation(async (_payload, { onEvent, signal }) => {
      capturedSignal = signal;
      onEvent({ type: 'delta', text: 'Partial streamed answer…' });
      await new Promise<void>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new ApiError({ status: 0, code: 'aborted', detail: 'Request cancelled.' }));
        });
      });
    });

    render(
      <AskTab
        pageData={BLOG_PAGE}
        loadingPage={false}
        restricted={false}
        duplicate={null}
        libraryIndex={null}
        savedClipOverride={null}
        quote="Chain of thought decomposition"
        onSetQuote={onSetQuote}
        fetchCurrentSelection={vi.fn(async () => 'Selected sentence')}
        usage={null}
        onRefreshUsage={vi.fn(async () => undefined)}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={vi.fn()}
      />
    );

    expect(screen.getByTestId('quoted-selection-card')).toHaveTextContent(
      'Chain of thought decomposition'
    );
    expect(screen.getByRole('button', { name: 'Explain this passage' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Explain this passage' }));
    expect(onSetQuote).toHaveBeenCalledWith(null);

    expect(await screen.findByText('Partial streamed answer…')).toBeInTheDocument();
    const stopBtn = screen.getByRole('button', { name: /stop generating/i });
    fireEvent.click(stopBtn);

    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /stop generating/i })).not.toBeInTheDocument();
    });
    expect(screen.getByText('Partial streamed answer…')).toBeInTheDocument();
    expect(screen.getByTestId('ai-stopped-status')).toHaveTextContent(/stopped/i);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('loads saved article history chronologically with inline [n] citations, toggles Page Summary, clears via API, and surfaces 429 quota errors', async () => {
    const savedClip: WebClip = {
      id: 77,
      url: BLOG_PAGE.url,
      title: BLOG_PAGE.title,
      author: 'Lilian Weng',
      domain: 'lilianweng.github.io',
      extracted_text: BLOG_PAGE.content,
      summary: 'Autonomous agents combine planning, memory, and tool use.',
      created_at: '2026-12-05T08:00:00Z',
      last_accessed: '2026-12-05T08:00:00Z',
      access_count: 1,
      has_embeddings: true,
      processing_status: 'completed',
    };

    vi.spyOn(libraryApi, 'getWebClip').mockResolvedValue(savedClip);
    vi.spyOn(libraryApi, 'getWebClipChatHistory').mockResolvedValue([
      {
        id: 2,
        user_question: 'Second question',
        ai_response: 'Second answer grounded in passage [1].',
        cited_text: '',
        sources: [{ index: 1, page: null, text: 'Long-term memory uses an external vector store.' }],
        related_documents: [],
        ai_model: 'deepseek',
        token_count: 20,
        created_at: '2026-12-05T09:00:00Z',
      },
      {
        id: 1,
        user_question: 'First question',
        ai_response: 'First answer',
        cited_text: '',
        sources: [],
        related_documents: [],
        ai_model: 'deepseek',
        token_count: 20,
        created_at: '2026-12-05T08:30:00Z',
      },
    ]);
    const clearSpy = vi.spyOn(libraryApi, 'clearConversation').mockResolvedValue({ deleted: 2 });

    vi.spyOn(sse, 'streamChatWithContent').mockRejectedValue(
      new ApiError({
        status: 429,
        code: 'quota_exceeded',
        detail: 'Daily AI question limit reached.',
        resetsAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
      })
    );

    render(
      <AskTab
        pageData={BLOG_PAGE}
        loadingPage={false}
        restricted={false}
        duplicate={{ kind: 'article', id: 77, title: BLOG_PAGE.title, folder: null, matchedBy: 'url' }}
        libraryIndex={{
          generated_at: null,
          folders: [],
          documents: [],
          web_clips: [
            {
              id: 77,
              url: BLOG_PAGE.url,
              title: BLOG_PAGE.title,
              author: 'Lilian Weng',
              domain: 'lilianweng.github.io',
              site_name: "Lil'Log",
              published_date: '2023-06-23',
              excerpt: '',
              reading_time_minutes: 18,
              folder: null,
              created_at: '2026-12-05T08:00:00Z',
              my_role: 'owner',
              is_shared: false,
              owner_name: 'Nazeef',
              processing_status: 'completed',
              has_embeddings: true,
            },
          ],
        }}
        savedClipOverride={null}
        quote={null}
        onSetQuote={vi.fn()}
        fetchCurrentSelection={vi.fn(async () => '')}
        usage={null}
        onRefreshUsage={vi.fn(async () => undefined)}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={vi.fn()}
      />
    );

    expect(await screen.findByText('First question')).toBeInTheDocument();
    expect(screen.getByText('Second question')).toBeInTheDocument();

    // Verify chronological order (First before Second)
    const firstEl = screen.getByText('First question');
    const secondEl = screen.getByText('Second question');
    expect(firstEl.compareDocumentPosition(secondEl) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // Inline article [1] citation chip opens excerpt popover on click
    const citationBtn = screen.getByRole('button', { name: 'Source 1' });
    fireEvent.click(citationBtn);
    expect(screen.getByTestId('citation-card')).toHaveTextContent(
      'Long-term memory uses an external vector store.'
    );
    expect(mockChrome.tabs.create).not.toHaveBeenCalled();

    // Toggle saved Page Summary card
    fireEvent.click(screen.getByRole('button', { name: /page summary/i }));
    expect(
      screen.getByText(/autonomous agents combine planning, memory, and tool use/i)
    ).toBeInTheDocument();

    // Quota error renders cleanly inline with reset time
    const textarea = screen.getByLabelText(/ask about this article/i);
    fireEvent.change(textarea, { target: { value: 'Another question' } });
    fireEvent.click(screen.getByRole('button', { name: /send question/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /daily ai question limit reached.*resets in/i
    );

    // Clear conversation calls backend clear endpoint for web_clip_id
    fireEvent.click(screen.getByRole('button', { name: /clear conversation/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm clear/i }));
    await waitFor(() => expect(clearSpy).toHaveBeenCalledWith({ web_clip_id: 77 }));
    expect(screen.queryByText('First question')).not.toBeInTheDocument();
  });

  it('uses Saved Paper ask_ai mode on academic abstract pages with clickable [n] page citations, Retry, and Clear', async () => {
    const askPayloads: AskDocumentPayload[] = [];
    const chatSpy = vi.spyOn(sse, 'streamChatWithContent');
    vi.spyOn(libraryApi, 'getDocumentChatHistory').mockResolvedValue([
      {
        id: 10,
        user_question: 'What frame rate does GameNGen achieve?',
        ai_response: 'GameNGen runs DOOM at 20 FPS on a single TPU [1].',
        cited_text: '',
        sources: [{ index: 1, page: 4, text: 'GameNGen simulates DOOM at over 20 frames per second.' }],
        related_documents: [],
        ai_model: 'deepseek',
        token_count: 55,
        created_at: '2026-12-06T09:00:00Z',
      },
    ]);
    const clearSpy = vi.spyOn(libraryApi, 'clearConversation').mockResolvedValue({ deleted: 2 });

    vi.spyOn(sse, 'streamAskDocument').mockImplementation(async (payload, { onEvent }) => {
      askPayloads.push(payload);
      onEvent({
        type: 'sources',
        sources: [{ index: 1, page: 7, text: 'Noise augmentation prevents auto-regressive drift.' }],
        related_documents: [
          {
            id: 91,
            title: 'World Models',
            similarity_score: 0.85,
            best_page: 3,
            excerpt: 'Latent dynamics models predict future states.',
          },
        ],
      });
      onEvent({ type: 'delta', text: 'Noise augmentation stabilizes rollouts [1].' });
      onEvent({
        type: 'done',
        conversation: {
          id: 10 + askPayloads.length,
          user_question: payload.query,
          ai_response: 'Noise augmentation stabilizes rollouts [1].',
          cited_text: payload.quote || '',
          sources: [{ index: 1, page: 7, text: 'Noise augmentation prevents auto-regressive drift.' }],
          related_documents: [
            {
              id: 91,
              title: 'World Models',
              similarity_score: 0.85,
              best_page: 3,
              excerpt: 'Latent dynamics models predict future states.',
            },
          ],
          ai_model: 'deepseek',
          token_count: 60,
          created_at: '2026-12-06T09:05:00Z',
        },
      });
    });

    render(
      <AskTab
        pageData={ARXIV_ABSTRACT_PAGE}
        loadingPage={false}
        restricted={false}
        duplicate={{
          kind: 'document',
          id: 55,
          title: ARXIV_ABSTRACT_PAGE.title,
          folder: null,
          matchedBy: 'arxiv',
        }}
        libraryIndex={makeLibraryIndexWithDoc(55, 'completed')}
        savedClipOverride={null}
        quote={null}
        onSetQuote={vi.fn()}
        fetchCurrentSelection={vi.fn(async () => '')}
        usage={null}
        onRefreshUsage={vi.fn(async () => undefined)}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={vi.fn()}
      />
    );

    expect(screen.getByTestId('ask-sync-indicator')).toHaveTextContent(/synced with saved pdf/i);
    expect(await screen.findByText(/GameNGen runs DOOM at 20 FPS/i)).toBeInTheDocument();

    // Clicking [1] on the loaded turn opens /doc/55?page=4 directly
    fireEvent.click(screen.getByRole('button', { name: 'Source 1, page 4' }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/55?page=4` });

    // Submit a new question -> calls streamAskDocument (never ephemeral chat_with_content)
    const textarea = screen.getByLabelText(/ask about this paper/i);
    fireEvent.change(textarea, { target: { value: 'How do they prevent drift?' } });
    fireEvent.click(screen.getByRole('button', { name: /send question/i }));

    expect(await screen.findByText(/Noise augmentation stabilizes rollouts/i)).toBeInTheDocument();
    expect(chatSpy).not.toHaveBeenCalled();
    expect(askPayloads[0]).toMatchObject({
      document_id: 55,
      query: 'How do they prevent drift?',
      include_history: true,
      include_library: true,
    });

    // Clicking [1] on the streamed turn opens /doc/55?page=7
    fireEvent.click(screen.getByRole('button', { name: 'Source 1, page 7' }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/55?page=7` });

    // Related library card uses qualitative pill
    expect(screen.getByText('Strong match')).toBeInTheDocument();

    // Retry re-submits via streamAskDocument
    const retryButtons = screen.getAllByRole('button', { name: /retry/i });
    fireEvent.click(retryButtons[retryButtons.length - 1]);
    await waitFor(() => expect(askPayloads).toHaveLength(2));
    expect(askPayloads[1]).toMatchObject({
      document_id: 55,
      query: 'How do they prevent drift?',
    });

    // Clear conversation calls backend clear endpoint for document_id
    fireEvent.click(screen.getByRole('button', { name: /clear conversation/i }));
    fireEvent.click(screen.getByRole('button', { name: /confirm clear/i }));
    await waitFor(() => expect(clearSpy).toHaveBeenCalledWith({ document_id: 55 }));
    expect(screen.queryByText(/Noise augmentation stabilizes rollouts/i)).not.toBeInTheDocument();
  });

  it('enters Saved Paper ask_ai chat on direct/wrapped PDF viewer tabs instead of showing a dead-end wall', async () => {
    vi.spyOn(libraryApi, 'getDocumentChatHistory').mockResolvedValue([]);
    const askSpy = vi.spyOn(sse, 'streamAskDocument').mockImplementation(async (payload, { onEvent }) => {
      onEvent({
        type: 'sources',
        sources: [{ index: 1, page: 2, text: 'Random forests achieved 86% accuracy.' }],
        related_documents: [],
      });
      onEvent({ type: 'delta', text: 'Random forests achieved 86% accuracy [1].' });
      onEvent({
        type: 'done',
        conversation: {
          id: 90,
          user_question: payload.query,
          ai_response: 'Random forests achieved 86% accuracy [1].',
          cited_text: '',
          sources: [{ index: 1, page: 2, text: 'Random forests achieved 86% accuracy.' }],
          related_documents: [],
          ai_model: 'deepseek',
          token_count: 35,
          created_at: '2026-12-06T10:00:00Z',
        },
      });
    });

    render(
      <AskTab
        pageData={WILEY_PDF_WRAPPER_PAGE}
        loadingPage={false}
        restricted={false}
        duplicate={{
          kind: 'document',
          id: 88,
          title: 'Diabetes prediction using machine learning',
          folder: null,
          matchedBy: 'doi',
        }}
        libraryIndex={makeLibraryIndexWithDoc(88, 'completed')}
        savedClipOverride={null}
        quote={null}
        onSetQuote={vi.fn()}
        fetchCurrentSelection={vi.fn(async () => '')}
        usage={null}
        onRefreshUsage={vi.fn(async () => undefined)}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={vi.fn()}
      />
    );

    expect(screen.queryByText(/this pdf is in your library/i)).not.toBeInTheDocument();
    expect(screen.getByTestId('ask-sync-indicator')).toHaveTextContent(/synced with saved pdf/i);

    // Open in PaperPal link still works from the sync header
    fireEvent.click(screen.getByRole('button', { name: /open in paperpal/i }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/88` });

    // Starter prompt submits via ask_ai
    fireEvent.click(await screen.findByRole('button', { name: 'Summarize methodology' }));
    expect(await screen.findByText(/Random forests achieved 86% accuracy/i)).toBeInTheDocument();
    expect(askSpy).toHaveBeenCalledWith(
      expect.objectContaining({ document_id: 88, query: 'Summarize methodology' }),
      expect.any(Object)
    );
  });

  it('polls while a saved PDF is indexing and unlocks chat automatically when completed', async () => {
    vi.spyOn(libraryApi, 'getDocumentChatHistory').mockResolvedValue([]);
    vi.spyOn(libraryApi, 'getProcessingStatuses').mockResolvedValue([
      {
        id: 55,
        processing_status: 'completed',
        processing_error: '',
        ai_skipped: false,
      },
    ]);
    const onRefreshLibrary = vi.fn(async () => undefined);

    render(
      <AskTab
        pageData={ARXIV_ABSTRACT_PAGE}
        loadingPage={false}
        restricted={false}
        duplicate={{
          kind: 'document',
          id: 55,
          title: ARXIV_ABSTRACT_PAGE.title,
          folder: null,
          matchedBy: 'arxiv',
        }}
        libraryIndex={makeLibraryIndexWithDoc(55, 'embeddings')}
        savedClipOverride={null}
        quote={null}
        onSetQuote={vi.fn()}
        fetchCurrentSelection={vi.fn(async () => '')}
        usage={null}
        onRefreshUsage={vi.fn(async () => undefined)}
        onRefreshLibrary={onRefreshLibrary}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={vi.fn()}
      />
    );

    // Banner shows initially while embeddings are in progress, then unlocks as polling resolves completed
    await waitFor(() => {
      expect(screen.queryByTestId('pdf-indexing-banner')).not.toBeInTheDocument();
      expect(screen.getByLabelText(/ask about this paper/i)).not.toBeDisabled();
    });
    expect(onRefreshLibrary).toHaveBeenCalled();
  });

  it('shows Import PDF CTA on unsaved direct PDF tabs and triggers onRequestSave', () => {
    const onRequestSave = vi.fn();

    render(
      <AskTab
        pageData={{
          pageKind: 'direct_pdf',
          url: 'https://arxiv.org/pdf/2408.14837.pdf',
          canonicalUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
          title: '2408.14837.pdf',
          content: '',
          contentMarkdown: '',
          excerpt: '',
          readingTimeMinutes: 0,
          selection: '',
          pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
          metadata: { domain: 'arxiv.org' },
        }}
        loadingPage={false}
        restricted={false}
        duplicate={null}
        libraryIndex={null}
        savedClipOverride={null}
        quote={null}
        onSetQuote={vi.fn()}
        fetchCurrentSelection={vi.fn(async () => '')}
        usage={null}
        onRefreshUsage={vi.fn(async () => undefined)}
        onSwitchToLibrary={vi.fn()}
        onRequestSave={onRequestSave}
      />
    );

    expect(screen.getByText(/import pdf to chat with page citations/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /import pdf/i }));
    expect(onRequestSave).toHaveBeenCalledTimes(1);
  });
});
