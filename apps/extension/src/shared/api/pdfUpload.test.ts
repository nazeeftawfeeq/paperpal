import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installChromeMock } from '../../test/chromeMock';
import { storage } from './client';
import {
  base64ToBytes,
  buildPdfUploadFormData,
  fetchPdfBytesWithCredentials,
  hasPdfMagicHeader,
  isDocumentOpenable,
  NOT_PDF_ERROR_MESSAGE,
  PdfCaptureError,
  pollDocumentProcessing,
  sanitizePdfFilename,
  uploadPdfBytes,
} from './pdfUpload';

const VALID_PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF');

describe('pdfUpload', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    installChromeMock();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('validates %PDF- magic header and rejects HTML paywall responses', () => {
    expect(hasPdfMagicHeader(VALID_PDF_BYTES)).toBe(true);
    expect(hasPdfMagicHeader(new TextEncoder().encode('\n%PDF-1.4\nbody'))).toBe(true);
    expect(hasPdfMagicHeader(new TextEncoder().encode('<!DOCTYPE html><html>Login</html>'))).toBe(
      false
    );
    expect(hasPdfMagicHeader(new Uint8Array([0x25, 0x50]))).toBe(false);
  });

  it('sanitizes filenames and builds FormData with clamped academic metadata', () => {
    expect(sanitizePdfFilename('Attention: Is / All? You * Need', 'https://arxiv.org/pdf/1706.03762.pdf')).toBe(
      'Attention Is All You Need.pdf'
    );
    expect(sanitizePdfFilename('Untitled', 'https://arxiv.org/pdf/2408.14837.pdf')).toBe(
      '2408.14837.pdf'
    );

    const longAuthor = Array(100).fill('Researcher Name').join(', ');
    const fd = buildPdfUploadFormData(VALID_PDF_BYTES, {
      title: 'Diffusion Models Are Real-Time Game Engines',
      pageUrl: 'https://arxiv.org/abs/2408.14837',
      pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
      folderId: 9,
      academic: {
        authors: [longAuthor],
        publicationYear: 2024,
        doi: 'https://doi.org/10.48550/arXiv.2408.14837',
        journal: 'ICLR',
        volume: '12',
        issue: '1',
        pages: '1-15',
        publisher: 'OpenReview',
      },
    });

    expect(fd.get('title')).toBe('Diffusion Models Are Real-Time Game Engines');
    expect(fd.get('extracted_title')).toBe('Diffusion Models Are Real-Time Game Engines');
    expect(fd.get('folder')).toBe('9');
    expect(fd.get('publication_year')).toBe('2024');
    expect(fd.get('doi')).toBe('10.48550/arXiv.2408.14837');
    expect(fd.get('journal')).toBe('ICLR');
    expect(fd.get('url')).toBe('https://arxiv.org/abs/2408.14837');
    expect(String(fd.get('author')).length).toBeLessThanOrEqual(500);
    expect(fd.get('file')).toBeInstanceOf(Blob);
  });

  it('fetches PDFs with credentials: include and throws actionable errors for HTML or oversized files', async () => {
    // 1. Valid PDF
    fetchMock.mockResolvedValueOnce(
      new Response(VALID_PDF_BYTES, {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'inline; filename="gamegen.pdf"',
        },
      })
    );
    const ok = await fetchPdfBytesWithCredentials('https://arxiv.org/pdf/2408.14837.pdf', 25);
    expect(ok.filename).toBe('gamegen.pdf');
    expect(hasPdfMagicHeader(ok.bytes)).toBe(true);
    expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe('include');

    // 2. HTML paywall response -> actionable NOT_PDF error
    fetchMock.mockResolvedValueOnce(
      new Response('<html><body>Please sign in via institution</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      })
    );
    await expect(
      fetchPdfBytesWithCredentials('https://publisher.example/paper.pdf', 25)
    ).rejects.toMatchObject({
      code: 'not_pdf',
      message: NOT_PDF_ERROR_MESSAGE,
    });

    // 3. Oversized Content-Length -> file_too_large before buffering
    fetchMock.mockResolvedValueOnce(
      new Response(VALID_PDF_BYTES, {
        status: 200,
        headers: { 'Content-Length': String(30 * 1024 * 1024) },
      })
    );
    await expect(
      fetchPdfBytesWithCredentials('https://publisher.example/huge.pdf', 25)
    ).rejects.toBeInstanceOf(PdfCaptureError);

    // 4. HTML PDF-viewer wrapper (e.g. Wiley /doi/pdf/ embedding /doi/pdfdirect/) -> 1-hop unwrap succeeds
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          '<html><body><iframe src="/doi/pdfdirect/10.1049/htl2.12039?download=true"></iframe></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(VALID_PDF_BYTES, {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'inline; filename="htl2.12039.pdf"',
          },
        })
      );

    const unwrapped = await fetchPdfBytesWithCredentials(
      'https://ietresearch.onlinelibrary.wiley.com/doi/pdf/10.1049/htl2.12039',
      25
    );
    expect(hasPdfMagicHeader(unwrapped.bytes)).toBe(true);
    expect(unwrapped.filename).toBe('htl2.12039.pdf');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://ietresearch.onlinelibrary.wiley.com/doi/pdfdirect/10.1049/htl2.12039?download=true',
      expect.objectContaining({ credentials: 'include' })
    );
  });

  it('uploads PDF bytes and polls processing_statuses until completed with openable check', async () => {
    await storage.setAuth('pp_ext_upload', null);

    expect(isDocumentOpenable('pending')).toBe(false);
    expect(isDocumentOpenable('extracting')).toBe(false);
    expect(isDocumentOpenable('ocr')).toBe(false);
    expect(isDocumentOpenable('metadata')).toBe(true);
    expect(isDocumentOpenable('summarizing')).toBe(true);
    expect(isDocumentOpenable('completed')).toBe(true);

    // Upload
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 77, title: 'GameNGen', processing_status: 'pending' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const uploaded = await uploadPdfBytes(VALID_PDF_BYTES, { title: 'GameNGen' });
    expect(uploaded.id).toBe(77);

    // Poll: metadata -> completed
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: 77, processing_status: 'metadata', processing_error: '', ai_skipped: false }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([{ id: 77, processing_status: 'completed', processing_error: '', ai_skipped: false }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const seenStatuses: string[] = [];
    const finalStatus = await pollDocumentProcessing(77, {
      intervalMs: 1,
      onStatus: (entry) => seenStatuses.push(entry.processing_status),
    });

    expect(seenStatuses).toEqual(['metadata', 'completed']);
    expect(finalStatus?.processing_status).toBe('completed');

    // base64ToBytes round-trip sanity
    const decoded = base64ToBytes(btoa('%PDF-1.7'));
    expect(hasPdfMagicHeader(decoded)).toBe(true);
  });

  it('unwraps IEEE stamp.jsp stampPDF/getPDF.jsp iframe in 1 hop', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(
          '<html><body><iframe src="/stampPDF/getPDF.jsp?tp=&amp;arnumber=10012345"></iframe></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(VALID_PDF_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        })
      );

    const result = await fetchPdfBytesWithCredentials(
      'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10012345',
      25
    );
    expect(hasPdfMagicHeader(result.bytes)).toBe(true);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://ieeexplore.ieee.org/stampPDF/getPDF.jsp?tp=&arnumber=10012345',
      expect.objectContaining({ credentials: 'include' })
    );
  });
});
