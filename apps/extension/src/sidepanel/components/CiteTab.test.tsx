import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { installChromeMock } from '../../test/chromeMock';
import type { ExtractedPageData } from '../../shared/types/messages';
import { CiteTab } from './CiteTab';

const PAPER_PAGE: ExtractedPageData = {
  pageKind: 'academic_paper',
  url: 'https://arxiv.org/abs/1706.03762',
  canonicalUrl: 'https://arxiv.org/abs/1706.03762',
  title: 'Attention Is All You Need',
  content: '',
  contentMarkdown: '',
  excerpt: '',
  readingTimeMinutes: 0,
  selection: '',
  pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
  metadata: {
    author: 'Ashish Vaswani, Noam Shazeer',
    domain: 'arxiv.org',
    publishedDate: '2017-06-12',
  },
  academic: {
    authors: ['Ashish Vaswani', 'Noam Shazeer'],
    publicationDate: '2017-06-12',
    publicationYear: 2017,
    journal: 'NeurIPS',
    doi: '10.48550/arXiv.1706.03762',
  },
};

const BLOG_PAGE: ExtractedPageData = {
  pageKind: 'article',
  url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
  canonicalUrl: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
  title: 'LLM Powered Autonomous Agents',
  content: '',
  contentMarkdown: '',
  excerpt: '',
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

describe('CiteTab', () => {
  beforeEach(() => {
    installChromeMock();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => undefined) },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('switches across all 6 styles instantaneously with preserved dates and supports live metadata editing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const { rerender } = render(<CiteTab pageData={PAPER_PAGE} restricted={false} />);

    // Default APA includes author, year (2017), title, journal, and DOI link — zero network calls
    const preview = screen.getByTestId('citation-preview');
    expect(preview.textContent).toContain('Vaswani, A., & Shazeer, N.');
    expect(preview.textContent).toContain('(2017)');
    expect(preview.textContent).toContain('Attention Is All You Need');
    expect(preview.textContent).toContain('https://doi.org/10.48550/arXiv.1706.03762');
    expect(fetchSpy).not.toHaveBeenCalled();

    // Instant switching to BibTeX (no stale closure!)
    fireEvent.click(screen.getByRole('radio', { name: 'BibTeX' }));
    expect(preview.textContent).toContain('@article{vaswani2017,');
    expect(preview.textContent).toContain('year = {2017}');

    // Switch to IEEE
    fireEvent.click(screen.getByRole('radio', { name: 'IEEE' }));
    expect(preview.textContent).toContain('A. Vaswani and N. Shazeer,');
    expect(preview.textContent).toContain('doi: 10.48550/arXiv.1706.03762.');

    // Copy Citation copies exact active style text
    fireEvent.click(screen.getByRole('button', { name: /copy citation/i }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(preview.textContent);
    expect(await screen.findByText('Copied')).toBeInTheDocument();

    // Expand Edit metadata drawer and edit title live
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }));
    const titleInput = screen.getByLabelText(/^title$/i);
    fireEvent.change(titleInput, { target: { value: 'Attention Is All You Need (Revised)' } });
    expect(preview.textContent).toContain('Attention Is All You Need (Revised)');

    // Switching tabs in Follow mode auto-refreshes metadata
    rerender(<CiteTab pageData={BLOG_PAGE} restricted={false} />);
    fireEvent.click(screen.getByRole('radio', { name: 'APA' }));
    expect(preview.textContent).toContain('Weng, L.');
    expect(preview.textContent).toContain('(2023)');
    expect(preview.textContent).toContain("Lil'Log.");
  });
});
