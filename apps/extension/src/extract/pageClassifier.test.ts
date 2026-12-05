import { describe, expect, it } from 'vitest';
import {
  classifyPage,
  collectProseSignals,
  isGoogleScholarUrl,
  isNonReadingWebApp,
} from './pageClassifier';

describe('pageClassifier', () => {
  it('detects restricted and direct PDF URLs / content types', () => {
    expect(classifyPage({ url: 'chrome://settings' })).toBe('restricted');
    expect(classifyPage({ url: 'about:blank' })).toBe('restricted');
    expect(classifyPage({ url: 'file:///C:/paper.pdf' })).toBe('restricted');

    expect(classifyPage({ url: 'https://arxiv.org/pdf/2408.14837' })).toBe('direct_pdf');
    expect(classifyPage({ url: 'https://openreview.net/pdf?id=abc123' })).toBe('direct_pdf');
    expect(classifyPage({ url: 'https://example.org/files/paper.pdf?token=1' })).toBe('direct_pdf');
    expect(
      classifyPage({ url: 'https://example.org/download?id=99', contentType: 'application/pdf' })
    ).toBe('direct_pdf');
  });

  it('detects academic paper platforms and Highwire / ScholarlyArticle metadata', () => {
    const academicUrls = [
      'https://arxiv.org/abs/2408.14837',
      'https://arxiv.org/html/2408.14837v1',
      'https://ar5iv.labs.arxiv.org/html/2408.14837',
      'https://www.biorxiv.org/content/10.1101/2024.01.01.573800v1',
      'https://www.medrxiv.org/content/10.1101/2024.01.01.24300001v1',
      'https://pubmed.ncbi.nlm.nih.gov/38123456/',
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC10812345/',
      'https://openreview.net/forum?id=H1e5GJBtDr',
      'https://www.semanticscholar.org/paper/Attention-Is-All-You-Need/204e3073870fae3d05bcbc2f6a8e263d9b72e776',
      'https://aclanthology.org/2023.acl-long.123/',
      'https://ieeexplore.ieee.org/document/9876543',
      'https://www.nature.com/articles/s41586-024-07487-w',
      'https://www.sciencedirect.com/science/article/pii/S000437022400001X',
      'https://link.springer.com/article/10.1007/s10994-024-06500-1',
      'https://dl.acm.org/doi/10.1145/3589132.3625599',
      'https://zenodo.org/records/12345678',
      'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0123456',
      'https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2024.123456/full',
    ];

    for (const url of academicUrls) {
      expect(classifyPage({ url }), url).toBe('academic_paper');
    }

    // Unknown publisher domain with citation_pdf_url or ScholarlyArticle JSON-LD
    expect(
      classifyPage({
        url: 'https://obscure-journal.edu/papers/42',
        meta: { hasCitationPdfUrl: true },
      })
    ).toBe('academic_paper');

    expect(
      classifyPage({
        url: 'https://obscure-journal.edu/papers/43',
        meta: { jsonLdTypes: ['ScholarlyArticle'] },
      })
    ).toBe('academic_paper');
  });

  it('detects blogs and long-form articles while excluding web apps, feeds, and search pages', () => {
    // Substack / Medium / personal blog with og:type="article"
    expect(
      classifyPage({
        url: 'https://lilianweng.github.io/posts/2023-06-23-agent/',
        meta: { ogType: 'article' },
        prose: { hasArticleOrMain: true, hasArticleTag: true, paragraphWords: 1200, linkDensity: 0.08 },
      })
    ).toBe('article');

    // JSON-LD BlogPosting
    expect(
      classifyPage({
        url: 'https://simonwillison.net/2026/Dec/5/sqlite/',
        meta: { jsonLdTypes: ['BlogPosting'] },
        prose: { hasArticleOrMain: true, hasArticleTag: true, paragraphWords: 320, linkDensity: 0.12 },
      })
    ).toBe('article');

    // Pure prose heuristic (>= 400 words in <article>/<main>, low link density)
    expect(
      classifyPage({
        url: 'https://paulgraham.com/read.html',
        prose: { hasArticleOrMain: true, hasArticleTag: false, paragraphWords: 550, linkDensity: 0.05 },
      })
    ).toBe('article');

    // Link directory / index with high link density is rejected
    expect(
      classifyPage({
        url: 'https://example.org/links-index',
        prose: { hasArticleOrMain: true, hasArticleTag: true, paragraphWords: 600, linkDensity: 0.62 },
      })
    ).toBe('general_web');

    // Short stub page with og:type="article" (< 150 words) is rejected
    expect(
      classifyPage({
        url: 'https://example.org/short-note',
        meta: { ogType: 'article' },
        prose: { hasArticleOrMain: true, hasArticleTag: true, paragraphWords: 45, linkDensity: 0.1 },
      })
    ).toBe('general_web');

    // Non-reading web apps, search engines, social feeds, PaperPal itself are ALWAYS excluded
    const excludedUrls = [
      'https://mail.google.com/mail/u/0/#inbox',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.google.com/search?q=transformers',
      'https://x.com/home',
      'https://www.reddit.com/r/MachineLearning/',
      'https://www.linkedin.com/feed/',
      'https://app.slack.com/client/T123/C456',
      'https://discord.com/channels/1/2',
      'https://www.notion.so/workspace/page',
      'https://linear.app/team/issue/PP-1',
      'https://www.figma.com/file/abc',
      'https://docs.google.com/document/d/123/edit',
      'https://www.amazon.com/dp/B000123',
      'https://github.com/owner/repo/pull/1',
      'https://paperpal.nazeef.dev/library',
      'https://scholar.google.com/scholar?q=attention',
    ];

    for (const url of excludedUrls) {
      expect(isNonReadingWebApp(url), url).toBe(true);
      expect(
        classifyPage({
          url,
          meta: { ogType: 'article', jsonLdTypes: ['BlogPosting'] },
          prose: { hasArticleOrMain: true, hasArticleTag: true, paragraphWords: 900, linkDensity: 0.05 },
        }),
        url
      ).toBe('general_web');
    }

    // Custom excluded origin (e.g. local PaperPal dev server)
    expect(
      classifyPage({
        url: 'https://my-paperpal.local/article/42',
        meta: { ogType: 'article' },
        prose: { hasArticleOrMain: true, hasArticleTag: true, paragraphWords: 800, linkDensity: 0.05 },
        excludedOrigins: ['https://my-paperpal.local'],
      })
    ).toBe('general_web');

    // Google Scholar helper
    expect(isGoogleScholarUrl('https://scholar.google.com/scholar?q=llm')).toBe(true);
    expect(isGoogleScholarUrl('https://scholar.google.co.uk/scholar?q=llm')).toBe(true);
    expect(isGoogleScholarUrl('https://blog.google/technology/ai/gemini/')).toBe(false);
  });

  it('measures paragraph words and link density cleanly via collectProseSignals', () => {
    const parser = new DOMParser();
    const proseWords = Array(420).fill('research').join(' ');
    const doc = parser.parseFromString(
      `<!DOCTYPE html><body><article><p>${proseWords}</p><p>See <a href="https://example.com">link</a> for details.</p></article></body>`,
      'text/html'
    );

    const signals = collectProseSignals(doc);
    expect(signals.hasArticleTag).toBe(true);
    expect(signals.hasArticleOrMain).toBe(true);
    expect(signals.paragraphWords).toBeGreaterThanOrEqual(420);
    expect(signals.linkDensity).toBeLessThan(0.05);
  });
});
