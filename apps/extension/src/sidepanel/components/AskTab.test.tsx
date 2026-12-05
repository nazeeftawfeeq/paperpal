import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { installChromeMock } from '../../test/chromeMock';
import * as sse from '../../shared/api/sse';
import { ApiError, libraryApi } from '../../shared/api/client';
import { WEB_URL } from '../../shared/config';
import type { ChatWithContentPayload, WebClip } from '../../shared/types/api';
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

describe('AskTab', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    mockChrome = installChromeMock();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('streams ephemeral Markdown answers without saving a clip, passes inline history, and opens related papers at ?page=N', async () => {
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
        ],
        ai_response: '**Key components**: planning and memory.',
      });
    });

    const clipSpy = vi.spyOn(libraryApi, 'clipFromWeb');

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

    // Click blog starter chip
    fireEvent.click(screen.getByRole('button', { name: 'Key takeaways' }));

    expect(await screen.findByText(/planning and memory\./i)).toBeInTheDocument();
    expect(payloads[0]).toMatchObject({
      save_clip: false,
      query: 'Key takeaways',
      include_library: true,
    });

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
    expect(onRefreshUsage).toHaveBeenCalled();
  });

  it('supports Stop generating (aborts active stream) and quoted selection card', async () => {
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

    // Start streaming via starter chip
    fireEvent.click(screen.getByRole('button', { name: 'Explain this passage' }));
    expect(onSetQuote).toHaveBeenCalledWith(null);

    expect(await screen.findByText('Partial streamed answer…')).toBeInTheDocument();
    const stopBtn = screen.getByRole('button', { name: /stop generating/i });
    fireEvent.click(stopBtn);

    expect(capturedSignal?.aborted).toBe(true);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /stop generating/i })).not.toBeInTheDocument();
    });
    // Partial answer remains visible without an error banner
    expect(screen.getByText('Partial streamed answer…')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('loads saved article history chronologically, toggles saved Page Summary, and surfaces 429 quota errors', async () => {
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
        ai_response: 'Second answer',
        cited_text: '',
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
        related_documents: [],
        ai_model: 'deepseek',
        token_count: 20,
        created_at: '2026-12-05T08:30:00Z',
      },
    ]);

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

    // Toggle saved Page Summary card
    fireEvent.click(screen.getByRole('button', { name: /page summary/i }));
    expect(
      screen.getByText(/autonomous agents combine planning, memory, and tool use/i)
    ).toBeInTheDocument();

    // Quota error renders cleanly inline with reset time
    const textarea = screen.getByLabelText(/ask about this page/i);
    fireEvent.change(textarea, { target: { value: 'Another question' } });
    fireEvent.click(screen.getByRole('button', { name: /send question/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/daily ai question limit reached.*resets in/i);
  });

  it('shows Open in PaperPal card instead of HTTP 400 on HTML-wrapped PDF viewers with no page text', () => {
    render(
      <AskTab
        pageData={{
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
        }}
        loadingPage={false}
        restricted={false}
        duplicate={{
          kind: 'document',
          id: 88,
          title: 'Diabetes prediction using machine learning',
          folder: null,
          matchedBy: 'doi',
        }}
        libraryIndex={null}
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

    expect(screen.getByText(/this pdf is in your library/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /open in paperpal/i }));
    expect(mockChrome.tabs.create).toHaveBeenCalledWith({ url: `${WEB_URL}/doc/88` });
  });
});
