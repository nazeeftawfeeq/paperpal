import { describe, expect, it } from 'vitest';
import {
  extractArxivIdFromUrl,
  extractEmbeddedPdfUrlFromHtml,
  extractPageMetadata,
  normalizeArxivId,
  normalizeDoi,
  resolveAcademicPdfUrl,
} from './academicMeta';

function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('academicMeta', () => {
  it('extracts Highwire Press multi-author metadata and resolves arXiv PDF URLs', () => {
    const doc = parseHtml(`<!DOCTYPE html>
      <html>
        <head>
          <title>[2408.14837] Diffusion Models Are Real-Time Game Engines</title>
          <link rel="canonical" href="https://arxiv.org/abs/2408.14837" />
          <meta name="citation_title" content="Diffusion Models Are Real-Time Game Engines" />
          <meta name="citation_author" content="Valevski, Dani" />
          <meta name="citation_author" content="Leviathan, Yaniv" />
          <meta name="citation_author" content="Arar, Moab" />
          <meta name="citation_date" content="2024/08/27" />
          <meta name="citation_arxiv_id" content="2408.14837" />
          <meta name="citation_doi" content="https://doi.org/10.48550/arXiv.2408.14837" />
          <meta name="citation_pdf_url" content="https://arxiv.org/pdf/2408.14837.pdf" />
          <meta name="citation_abstract" content="We present GameNGen, the first game engine powered entirely by a neural model." />
        </head>
        <body><h1>Diffusion Models Are Real-Time Game Engines</h1></body>
      </html>`);

    const meta = extractPageMetadata(doc, 'https://arxiv.org/abs/2408.14837v2');
    expect(meta.title).toBe('Diffusion Models Are Real-Time Game Engines');
    expect(meta.authors).toEqual(['Valevski, Dani', 'Leviathan, Yaniv', 'Arar, Moab']);
    expect(meta.publishedDate).toBe('2024-08-27');
    expect(meta.publicationYear).toBe(2024);
    expect(meta.pdfUrl).toBe('https://arxiv.org/pdf/2408.14837.pdf');
    expect(meta.academic).toMatchObject({
      doi: '10.48550/arXiv.2408.14837',
      arxivId: '2408.14837',
      publicationYear: 2024,
      pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
    });
    expect(meta.classifierSignals.hasCitationPdfUrl).toBe(true);
  });

  it('resolves PDF URLs across PubMed, bioRxiv, OpenReview, Nature, Springer, ACM, ACL, PLOS, Frontiers', () => {
    const emptyDoc = parseHtml('<html><head></head><body></body></html>');

    expect(resolveAcademicPdfUrl('https://arxiv.org/html/2408.14837v1', emptyDoc)).toBe(
      'https://arxiv.org/pdf/2408.14837v1.pdf'
    );
    expect(
      resolveAcademicPdfUrl('https://www.biorxiv.org/content/10.1101/2024.05.01.592000v2', emptyDoc)
    ).toBe('https://www.biorxiv.org/content/10.1101/2024.05.01.592000v2.full.pdf');
    expect(resolveAcademicPdfUrl('https://openreview.net/forum?id=H1e5GJBtDr', emptyDoc)).toBe(
      'https://openreview.net/pdf?id=H1e5GJBtDr'
    );
    expect(resolveAcademicPdfUrl('https://aclanthology.org/2023.acl-long.123/', emptyDoc)).toBe(
      'https://aclanthology.org/2023.acl-long.123.pdf'
    );
    expect(resolveAcademicPdfUrl('https://www.nature.com/articles/s41586-024-07487-w', emptyDoc)).toBe(
      'https://www.nature.com/articles/s41586-024-07487-w.pdf'
    );
    expect(
      resolveAcademicPdfUrl('https://link.springer.com/article/10.1007/s10994-024-06500-1', emptyDoc)
    ).toBe('https://link.springer.com/content/pdf/10.1007/s10994-024-06500-1.pdf');
    expect(
      resolveAcademicPdfUrl('https://dl.acm.org/doi/abs/10.1145/3589132.3625599', emptyDoc)
    ).toBe('https://dl.acm.org/doi/pdf/10.1145/3589132.3625599');
    expect(
      resolveAcademicPdfUrl(
        'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0123456',
        emptyDoc
      )
    ).toBe(
      'https://journals.plos.org/plosone/article/file?id=10.1371%2Fjournal.pone.0123456&type=printable'
    );
    expect(
      resolveAcademicPdfUrl(
        'https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2024.123/full',
        emptyDoc
      )
    ).toBe('https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2024.123/pdf');

    // PubMed with PMC free full-text link
    const pubmedDoc = parseHtml(
      `<html><body><a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC10812345/">Free PMC article</a></body></html>`
    );
    expect(resolveAcademicPdfUrl('https://pubmed.ncbi.nlm.nih.gov/38123456/', pubmedDoc)).toBe(
      'https://pmc.ncbi.nlm.nih.gov/articles/PMC10812345/pdf/'
    );
  });

  it('extracts JSON-LD BlogPosting (@graph), OpenGraph, and <time> metadata for blogs', () => {
    const blogDoc = parseHtml(`<!DOCTYPE html>
      <html>
        <head>
          <title>LLM Powered Autonomous Agents | Lil'Log</title>
          <meta property="og:type" content="article" />
          <meta property="og:site_name" content="Lil'Log" />
          <meta property="og:description" content="Building agents with LLM as core controller." />
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "BlogPosting",
                  "headline": "LLM Powered Autonomous Agents",
                  "author": { "@type": "Person", "name": "Lilian Weng" },
                  "datePublished": "2023-06-23T00:00:00Z",
                  "publisher": { "@type": "Organization", "name": "Lil'Log" }
                }
              ]
            }
          </script>
        </head>
        <body><article><time datetime="2023-06-23">June 23, 2023</time></article></body>
      </html>`);

    const meta = extractPageMetadata(blogDoc, 'https://lilianweng.github.io/posts/2023-06-23-agent/');
    expect(meta.title).toBe('LLM Powered Autonomous Agents');
    expect(meta.authors).toEqual(['Lilian Weng']);
    expect(meta.siteName).toBe("Lil'Log");
    expect(meta.publishedDate).toBe('2023-06-23');
    expect(meta.publicationYear).toBe(2023);
    expect(meta.pdfUrl).toBeNull();
    expect(meta.classifierSignals.ogType).toBe('article');
    expect(meta.classifierSignals.jsonLdTypes).toContain('BlogPosting');
  });

  it('falls back cleanly through Dublin Core and DOM elements and normalizes DOIs/arXiv IDs', () => {
    const dcDoc = parseHtml(`<!DOCTYPE html>
      <html>
        <head>
          <meta name="DC.title" content="Archival Monograph on Game Preservation" />
          <meta name="DC.creator" content="Frank Cifaldi" />
          <meta name="DC.date" content="2023-07-10" />
          <meta name="DC.identifier" content="doi:10.5281/zenodo.7996492." />
          <meta name="DC.publisher" content="Video Game History Foundation" />
        </head>
        <body></body>
      </html>`);

    const meta = extractPageMetadata(dcDoc, 'https://archive.example.org/monograph');
    expect(meta.title).toBe('Archival Monograph on Game Preservation');
    expect(meta.authors).toEqual(['Frank Cifaldi']);
    expect(meta.academic?.doi).toBe('10.5281/zenodo.7996492');
    expect(meta.academic?.publisher).toBe('Video Game History Foundation');

    expect(normalizeDoi('https://dx.doi.org/10.1038/s41586-021-03819-2.')).toBe(
      '10.1038/s41586-021-03819-2'
    );
    expect(normalizeDoi('not-a-doi')).toBeUndefined();
    expect(normalizeArxivId('arXiv:1706.03762v7')).toBe('1706.03762v7');
    expect(extractArxivIdFromUrl('https://arxiv.org/pdf/1706.03762v5.pdf')).toBe('1706.03762v5');
  });

  it('resolves Wiley /doi/pdf/ HTML wrappers to /doi/pdfdirect/ and unwraps embedded PDF iframes while skipping challenges', () => {
    const wileyUrl = 'https://ietresearch.onlinelibrary.wiley.com/doi/pdf/10.1049/htl2.12039';

    // Case 1: Wiley citation_pdf_url points to /doi/pdf/ wrapper -> rewritten to /doi/pdfdirect/
    const wileyMetaDoc = parseHtml(`<html><head>
      <meta name="citation_pdf_url" content="${wileyUrl}" />
    </head><body></body></html>`);
    expect(resolveAcademicPdfUrl(wileyUrl, wileyMetaDoc, wileyUrl)).toBe(
      'https://ietresearch.onlinelibrary.wiley.com/doi/pdfdirect/10.1049/htl2.12039?download=true'
    );

    // Case 2: Embedded <iframe src="/doi/pdfdirect/..."> in DOM takes priority
    const wileyFrameDoc = parseHtml(
      `<html><body><iframe src="/doi/pdfdirect/10.1049/htl2.12039"></iframe></body></html>`
    );
    expect(resolveAcademicPdfUrl(wileyUrl, wileyFrameDoc, wileyUrl)).toBe(
      'https://ietresearch.onlinelibrary.wiley.com/doi/pdfdirect/10.1049/htl2.12039'
    );

    // Case 3: Pure HTML 1-hop extractor works for IEEE stamp.jsp iframe & <embed type="application/pdf">
    const ieeeHtml =
      '<html><body><iframe src="https://ieeexplore.ieee.org/ielx7/6287639/10005208/10012345.pdf?tp=&amp;arnumber=10012345"></iframe></body></html>';
    expect(
      extractEmbeddedPdfUrlFromHtml(ieeeHtml, 'https://ieeexplore.ieee.org/stamp/stamp.jsp?arnumber=10012345')
    ).toBe('https://ieeexplore.ieee.org/ielx7/6287639/10005208/10012345.pdf?tp=&arnumber=10012345');

    // Case 4: Refuses to follow anti-bot / Cloudflare challenge HTML
    const challengeHtml =
      '<html><body><title>Just a moment...</title><div class="cf-turnstile"></div><iframe src="/doi/pdfdirect/10.1049/htl2.12039"></iframe></body></html>';
    expect(extractEmbeddedPdfUrlFromHtml(challengeHtml, wileyUrl)).toBeNull();
  });

  it('resolves IEEE Xplore document URLs and unwraps stamp.jsp iframes (ielx & stampPDF/getPDF.jsp)', () => {
    const emptyDoc = parseHtml('<html><head></head><body></body></html>');

    expect(resolveAcademicPdfUrl('https://ieeexplore.ieee.org/document/10012345', emptyDoc)).toBe(
      'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10012345'
    );
    expect(
      resolveAcademicPdfUrl('https://ieeexplore.ieee.org/abstract/document/9876543/', null)
    ).toBe('https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=9876543');

    // stamp.jsp with /stampPDF/getPDF.jsp iframe
    const stampGetPdfHtml =
      '<html><body><iframe src="/stampPDF/getPDF.jsp?tp=&amp;arnumber=10012345&amp;ref="></iframe></body></html>';
    expect(
      extractEmbeddedPdfUrlFromHtml(
        stampGetPdfHtml,
        'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10012345'
      )
    ).toBe('https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=10012345&ref=');
  });

  it('resolves ScienceDirect PII URLs (DOM link + fallback) and extracts canonical DOI link', () => {
    const sdUrl = 'https://www.sciencedirect.com/science/article/abs/pii/S0004370223001234';

    // DOM a[href*="/pdfft"] preferred
    const domPdfDoc = parseHtml(`<html><body>
      <a class="PdfLink" href="/science/article/pii/S0004370223001234/pdfft?md5=abc123&amp;pid=1-s2.0.pdf">View PDF</a>
      <a class="doi" href="https://doi.org/10.1016/j.artint.2023.103999">https://doi.org/10.1016/j.artint.2023.103999</a>
    </body></html>`);
    const meta = extractPageMetadata(domPdfDoc, sdUrl);
    expect(meta.pdfUrl).toBe(
      'https://www.sciencedirect.com/science/article/pii/S0004370223001234/pdfft?md5=abc123&pid=1-s2.0.pdf'
    );
    expect(meta.academic?.doi).toBe('10.1016/j.artint.2023.103999');

    // Fallback URL construction when DOM has no PDF link (or doc is null)
    const emptyDoc = parseHtml('<html><body></body></html>');
    expect(resolveAcademicPdfUrl(sdUrl, emptyDoc)).toBe(
      'https://www.sciencedirect.com/science/article/pii/S0004370223001234/pdfft?isDTMRedir=true&download=true'
    );
    expect(
      resolveAcademicPdfUrl(
        'https://www.sciencedirect.com/science/article/pii/S0167739X24000012',
        null
      )
    ).toBe(
      'https://www.sciencedirect.com/science/article/pii/S0167739X24000012/pdfft?isDTMRedir=true&download=true'
    );
  });
});
