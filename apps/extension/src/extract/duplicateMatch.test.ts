import { describe, expect, it } from 'vitest';
import type { LibraryIndex } from '../shared/types/api';
import {
  findDuplicateInIndex,
  normalizeTitleForMatch,
  normalizeUrlForMatch,
} from './duplicateMatch';

const SAMPLE_INDEX: LibraryIndex = {
  generated_at: '2026-12-05T00:00:00Z',
  folders: [],
  documents: [
    {
      id: 101,
      title: 'Attention Is All You Need',
      extracted_title: 'Attention Is All You Need',
      author: 'Ashish Vaswani',
      publication_year: 2017,
      journal: 'NeurIPS',
      doi: '10.48550/arXiv.1706.03762',
      url: 'https://arxiv.org/abs/1706.03762v1',
      folder: 3,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      my_role: 'owner',
      is_shared: false,
      owner_name: null,
      processing_status: 'completed',
      ai_skipped: false,
      processing_error: '',
      page_count: 15,
      size_bytes: 200000,
      last_read_at: null,
      last_read_page: null,
      annotation_count: 0,
      has_note: false,
    },
    {
      id: 102,
      title: 'AlphaFold2 Paper',
      extracted_title: 'Highly accurate protein structure prediction with AlphaFold',
      author: 'John Jumper',
      publication_year: 2021,
      journal: 'Nature',
      doi: '10.1038/s41586-021-03819-2',
      url: 'https://www.nature.com/articles/s41586-021-03819-2',
      folder: null,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      my_role: 'owner',
      is_shared: false,
      owner_name: null,
      processing_status: 'completed',
      ai_skipped: false,
      processing_error: '',
      page_count: 12,
      size_bytes: 300000,
      last_read_at: null,
      last_read_page: null,
      annotation_count: 0,
      has_note: false,
    },
  ],
  web_clips: [
    {
      id: 201,
      url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
      title: 'LLM Powered Autonomous Agents',
      author: 'Lilian Weng',
      domain: 'lilianweng.github.io',
      site_name: "Lil'Log",
      published_date: '2023-06-23',
      excerpt: 'Building agents...',
      reading_time_minutes: 18,
      folder: 7,
      created_at: '2026-12-02T00:00:00Z',
      my_role: 'owner',
      is_shared: false,
      owner_name: null,
      processing_status: 'completed',
      has_embeddings: true,
    },
  ],
};

describe('duplicateMatch', () => {
  it('normalizes URLs by stripping www, hash, trailing slash, and UTM/tracking params', () => {
    expect(
      normalizeUrlForMatch(
        'https://www.Example.com/posts/demo/?utm_source=hn&b=2&fbclid=xyz&a=1#section'
      )
    ).toBe('example.com/posts/demo?a=1&b=2');
  });

  it('matches papers by normalized DOI regardless of URL prefix or case', () => {
    const match = findDuplicateInIndex(
      {
        url: 'https://pubmed.ncbi.nlm.nih.gov/34265844/',
        doi: 'https://doi.org/10.1038/S41586-021-03819-2',
      },
      SAMPLE_INDEX
    );
    expect(match).toEqual({
      kind: 'document',
      id: 102,
      title: 'Highly accurate protein structure prediction with AlphaFold',
      folder: null,
      matchedBy: 'doi',
    });
  });

  it('matches arXiv papers across abs/pdf/html URLs and different versions', () => {
    const match = findDuplicateInIndex(
      {
        url: 'https://arxiv.org/pdf/1706.03762v7.pdf',
        arxivId: '1706.03762v7',
      },
      SAMPLE_INDEX
    );
    expect(match).toEqual({
      kind: 'document',
      id: 101,
      title: 'Attention Is All You Need',
      folder: 3,
      matchedBy: 'arxiv',
    });
  });

  it('matches saved articles by canonical URL ignoring tracking query params & hash', () => {
    const match = findDuplicateInIndex(
      {
        url: 'https://lilianweng.github.io/posts/2023-06-23-agent?utm_source=twitter#planning',
      },
      SAMPLE_INDEX
    );
    expect(match).toEqual({
      kind: 'article',
      id: 201,
      title: 'LLM Powered Autonomous Agents',
      folder: 7,
      matchedBy: 'url',
    });
  });

  it('matches by normalized title for sufficiently long titles and avoids short false positives', () => {
    expect(normalizeTitleForMatch('Café: Résumé—2026!')).toBe('cafe resume 2026');

    const titleMatch = findDuplicateInIndex(
      {
        url: 'https://mirror.example.org/paper',
        title: 'Highly accurate protein structure prediction with AlphaFold!',
      },
      SAMPLE_INDEX
    );
    expect(titleMatch).toMatchObject({ kind: 'document', id: 102, matchedBy: 'title' });

    // Short title (< 15 chars) never false-matches
    const shortIndex: LibraryIndex = {
      ...SAMPLE_INDEX,
      web_clips: [
        {
          ...SAMPLE_INDEX.web_clips[0],
          id: 202,
          url: 'https://other.example/x',
          title: 'Overview',
        },
      ],
    };
    expect(
      findDuplicateInIndex({ url: 'https://brand-new.example/y', title: 'Overview' }, shortIndex)
    ).toBeNull();
  });
});
