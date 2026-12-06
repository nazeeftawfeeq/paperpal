import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installChromeMock } from '../test/chromeMock';
import { STORAGE_KEYS } from '../shared/api/client';
import {
  enhanceGoogleScholarResults,
  initSavePill,
  parseScholarMetaLine,
  PILL_HOST_ID,
  shouldShowPillForKind,
} from './savePill';

function makeDoc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html');
}

describe('savePill (Shadow-DOM pill & Google Scholar inline links)', () => {
  let mockChrome: ReturnType<typeof installChromeMock>;

  beforeEach(() => {
    mockChrome = installChromeMock();
    document.getElementById(PILL_HOST_ID)?.remove();
  });

  it('enforces the 3-way inPagePillMode rules cleanly', () => {
    expect(shouldShowPillForKind('academic_paper', true, 'papers_and_articles')).toBe('pdf');
    expect(shouldShowPillForKind('article', false, 'papers_and_articles')).toBe('article');
    expect(shouldShowPillForKind('article', false, 'academic_only')).toBeNull();
    expect(shouldShowPillForKind('academic_paper', true, 'academic_only')).toBe('pdf');
    expect(shouldShowPillForKind('academic_paper', true, 'off')).toBeNull();
    expect(shouldShowPillForKind('general_web', false, 'papers_and_articles')).toBeNull();
  });

  it('exits with zero DOM mutations when disconnected, muted, off, or on web apps', async () => {
    const arxivDoc = makeDoc(`<!DOCTYPE html>
      <html>
        <head>
          <meta name="citation_title" content="Test Paper" />
          <meta name="citation_pdf_url" content="https://arxiv.org/pdf/2408.14837.pdf" />
        </head>
        <body><h1>Test Paper</h1></body>
      </html>`);

    // 1. Disconnected -> zero DOM impact
    expect(await initSavePill(arxivDoc, 'https://arxiv.org/abs/2408.14837')).toBeNull();
    expect(arxivDoc.getElementById(PILL_HOST_ID)).toBeNull();

    // Connect user
    await chrome.storage.local.set({ [STORAGE_KEYS.TOKEN]: 'pp_ext_live' });

    // 2. Mode = off -> zero DOM impact
    await chrome.storage.local.set({ [STORAGE_KEYS.PILL_MODE]: 'off' });
    expect(await initSavePill(arxivDoc, 'https://arxiv.org/abs/2408.14837')).toBeNull();
    expect(arxivDoc.getElementById(PILL_HOST_ID)).toBeNull();

    // 3. Muted origin -> zero DOM impact
    await chrome.storage.local.set({
      [STORAGE_KEYS.PILL_MODE]: 'papers_and_articles',
      [STORAGE_KEYS.MUTED_ORIGINS]: ['https://arxiv.org'],
    });
    expect(await initSavePill(arxivDoc, 'https://arxiv.org/abs/2408.14837')).toBeNull();

    // 4. Web app (Gmail) -> zero DOM impact
    await chrome.storage.local.set({ [STORAGE_KEYS.MUTED_ORIGINS]: [] });
    const gmailDoc = makeDoc('<html><body><main><p>Inbox</p></main></body></html>');
    expect(await initSavePill(gmailDoc, 'https://mail.google.com/mail/u/0/#inbox')).toBeNull();
    expect(gmailDoc.getElementById(PILL_HOST_ID)).toBeNull();
  });

  it('mounts Shadow-DOM PDF pill on arXiv, updates on duplicate check, and supports Hide on this site', async () => {
    await chrome.storage.local.set({
      [STORAGE_KEYS.TOKEN]: 'pp_ext_live',
      [STORAGE_KEYS.PILL_MODE]: 'papers_and_articles',
      [STORAGE_KEYS.THEME]: 'dark',
    });

    mockChrome.runtime.sendMessage.mockImplementation((rawMsg: unknown) => {
      const msg = rawMsg as { action?: string } | undefined;
      if (msg?.action === 'checkDuplicate') {
        return Promise.resolve({
          success: true,
          data: {
            kind: 'document',
            id: 42,
            title: 'GameNGen',
            folder: null,
            matchedBy: 'arxiv',
          },
        });
      }
      return Promise.resolve({ success: true, data: null });
    });

    const arxivDoc = makeDoc(`<!DOCTYPE html>
      <html>
        <head>
          <meta name="citation_title" content="Diffusion Models Are Real-Time Game Engines" />
          <meta name="citation_arxiv_id" content="2408.14837" />
          <meta name="citation_pdf_url" content="https://arxiv.org/pdf/2408.14837.pdf" />
        </head>
        <body><h1>GameNGen</h1></body>
      </html>`);

    const handle = await initSavePill(arxivDoc, 'https://arxiv.org/abs/2408.14837');
    expect(handle).not.toBeNull();

    const host = arxivDoc.getElementById(PILL_HOST_ID);
    expect(host).not.toBeNull();
    expect(host?.shadowRoot).not.toBeNull();

    // Wait a microtask for async duplicate lookup
    await Promise.resolve();
    await Promise.resolve();

    const root = host!.shadowRoot!.querySelector('.pp-root');
    expect(root?.getAttribute('data-theme')).toBe('dark');
    expect(host!.shadowRoot!.querySelector('.pp-main-btn')?.textContent).toContain(
      'In PaperPal · Open ↗'
    );

    // Click close -> click "Hide on this site"
    const closeBtn = host!.shadowRoot!.querySelector<HTMLButtonElement>('.pp-close-btn')!;
    closeBtn.click();
    const muteBtn = host!.shadowRoot!.querySelector<HTMLButtonElement>('.pp-mute')!;
    muteBtn.click();

    expect(arxivDoc.getElementById(PILL_HOST_ID)).toBeNull();
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      action: 'muteOrigin',
      origin: 'https://arxiv.org',
    });
  });

  it('mounts article pill on blogs in papers_and_articles mode and skips in academic_only mode', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.TOKEN]: 'pp_ext_live' });
    mockChrome.runtime.sendMessage.mockResolvedValue({ success: true, data: null });

    const longBody = Array(420).fill('engineering').join(' ');
    const makeBlogDoc = () =>
      makeDoc(`<!DOCTYPE html>
        <html>
          <head><meta property="og:type" content="article" /></head>
          <body><article><h1>Deep Dive</h1><p>${longBody}</p></article></body>
        </html>`);

    // academic_only -> does not mount
    await chrome.storage.local.set({ [STORAGE_KEYS.PILL_MODE]: 'academic_only' });
    const doc1 = makeBlogDoc();
    expect(await initSavePill(doc1, 'https://blog.example.org/deep-dive')).toBeNull();
    expect(doc1.getElementById(PILL_HOST_ID)).toBeNull();

    // papers_and_articles -> mounts "Save article to PaperPal"
    await chrome.storage.local.set({ [STORAGE_KEYS.PILL_MODE]: 'papers_and_articles' });
    const doc2 = makeBlogDoc();
    const handle = await initSavePill(doc2, 'https://blog.example.org/deep-dive');
    expect(handle).not.toBeNull();
    const host = doc2.getElementById(PILL_HOST_ID)!;
    expect(host.shadowRoot!.querySelector('.pp-main-btn')?.textContent).toContain(
      'Save article to PaperPal'
    );
    handle?.unmount();
  });

  it('defaults to academic_only when inPagePillMode is unset (skips blogs, shows on papers)', async () => {
    await chrome.storage.local.set({ [STORAGE_KEYS.TOKEN]: 'pp_ext_live' });
    mockChrome.runtime.sendMessage.mockResolvedValue({ success: true, data: null });

    const longBody = Array(420).fill('engineering').join(' ');
    const blogDoc = makeDoc(`<!DOCTYPE html>
      <html>
        <head><meta property="og:type" content="article" /></head>
        <body><article><h1>Deep Dive</h1><p>${longBody}</p></article></body>
      </html>`);
    expect(await initSavePill(blogDoc, 'https://blog.example.org/deep-dive')).toBeNull();
    expect(blogDoc.getElementById(PILL_HOST_ID)).toBeNull();

    const arxivDoc = makeDoc(`<!DOCTYPE html>
      <html>
        <head>
          <meta name="citation_title" content="Test Paper" />
          <meta name="citation_pdf_url" content="https://arxiv.org/pdf/2408.14837.pdf" />
        </head>
        <body><h1>Test Paper</h1></body>
      </html>`);
    const handle = await initSavePill(arxivDoc, 'https://arxiv.org/abs/2408.14837');
    expect(handle).not.toBeNull();
    handle?.unmount();
  });

  it('parses Google Scholar .gs_a metadata lines cleanly', () => {
    expect(
      parseScholarMetaLine(
        'A Vaswani, N Shazeer, N Parmar\u2026 - Advances in neural information processing systems, 2017 - proceedings.neurips.cc'
      )
    ).toEqual({
      authors: ['A Vaswani', 'N Shazeer', 'N Parmar'],
      author: 'A Vaswani, N Shazeer, N Parmar',
      publicationYear: 2017,
      journal: 'Advances in neural information processing systems',
      publisher: 'proceedings.neurips.cc',
    });

    expect(parseScholarMetaLine('M Author - 2021 - arxiv.org')).toEqual({
      authors: ['M Author'],
      author: 'M Author',
      publicationYear: 2021,
      journal: undefined,
      publisher: 'arxiv.org',
    });
  });

  it('injects inline Save PDF links on Google Scholar with .gs_a metadata and batch duplicate badges', async () => {
    await chrome.storage.local.set({
      [STORAGE_KEYS.TOKEN]: 'pp_ext_live',
      [STORAGE_KEYS.PILL_MODE]: 'academic_only',
    });
    mockChrome.runtime.sendMessage.mockImplementation((rawMsg: unknown) => {
      const msg = rawMsg as { action?: string } | undefined;
      if (msg?.action === 'checkDuplicates') {
        return Promise.resolve({
          success: true,
          data: [
            null,
            {
              kind: 'document',
              id: 501,
              title: 'GameNGen',
              folder: null,
              matchedBy: 'arxiv',
            },
          ],
        });
      }
      if (msg?.action === 'savePdf') {
        return Promise.resolve({
          success: true,
          data: { id: 88, title: 'Attention Is All You Need' },
        });
      }
      return Promise.resolve({ success: true, data: null });
    });

    const scholarDoc = makeDoc(`<!DOCTYPE html>
      <html>
        <body>
          <div class="gs_r gs_or gs_scl">
            <div class="gs_ggs gs_fl">
              <div class="gs_ggsd"><div class="gs_or_ggsm"><a href="https://arxiv.org/pdf/1706.03762.pdf">[PDF] arxiv.org</a></div></div>
            </div>
            <div class="gs_ri">
              <h3 class="gs_rt"><a href="https://arxiv.org/abs/1706.03762">Attention Is All You Need</a></h3>
              <div class="gs_a">A Vaswani, N Shazeer - NeurIPS, 2017 - proceedings.neurips.cc</div>
            </div>
          </div>
          <div class="gs_r gs_or gs_scl">
            <div class="gs_ggs gs_fl">
              <div class="gs_ggsd"><div class="gs_or_ggsm"><a href="https://arxiv.org/pdf/2408.14837.pdf">[PDF] arxiv.org</a></div></div>
            </div>
            <div class="gs_ri">
              <h3 class="gs_rt"><a href="https://arxiv.org/abs/2408.14837">Diffusion Models Are Real-Time Game Engines</a></h3>
              <div class="gs_a">D Valevski, Y Leviathan - arXiv preprint, 2024 - arxiv.org</div>
            </div>
          </div>
          <div class="gs_r gs_or gs_scl">
            <div class="gs_ri">
              <h3 class="gs_rt"><a href="https://paywall.example/paper">Paper Without PDF Link</a></h3>
            </div>
          </div>
        </body>
      </html>`);

    // initSavePill on Google Scholar returns null (no corner pill) and enhances PDF cards inline
    const handle = await initSavePill(scholarDoc, 'https://scholar.google.com/scholar?q=attention');
    expect(handle).toBeNull();
    expect(scholarDoc.getElementById(PILL_HOST_ID)).toBeNull();

    const saveButtons = scholarDoc.querySelectorAll<HTMLButtonElement>('[data-paperpal-scholar-save="1"]');
    expect(saveButtons).toHaveLength(2);

    // Wait for single batch checkDuplicates to mark card 2 as In PaperPal · Open ↗
    await vi.waitFor(() => {
      expect(saveButtons[1].textContent).toBe('In PaperPal · Open ↗');
    });
    expect(saveButtons[0].textContent).toBe('Save PDF');
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      action: 'checkDuplicates',
      items: [
        {
          url: 'https://arxiv.org/abs/1706.03762',
          pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
          title: 'Attention Is All You Need',
          arxivId: '1706.03762',
        },
        {
          url: 'https://arxiv.org/abs/2408.14837',
          pdfUrl: 'https://arxiv.org/pdf/2408.14837.pdf',
          title: 'Diffusion Models Are Real-Time Game Engines',
          arxivId: '2408.14837',
        },
      ],
    });

    // Idempotent on second call
    expect(enhanceGoogleScholarResults(scholarDoc)).toBe(0);

    // Clicking saves via background with parsed metadata and updates button to Saved · Open ↗
    saveButtons[0].click();
    await vi.waitFor(() => {
      expect(saveButtons[0].textContent).toBe('Saved · Open ↗');
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      action: 'savePdf',
      data: {
        pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
        title: 'Attention Is All You Need',
        pageUrl: 'https://arxiv.org/abs/1706.03762',
        author: 'A Vaswani, N Shazeer',
        academic: {
          authors: ['A Vaswani', 'N Shazeer'],
          publicationYear: 2017,
          journal: 'NeurIPS',
          publisher: 'proceedings.neurips.cc',
          arxivId: '1706.03762',
          pdfUrl: 'https://arxiv.org/pdf/1706.03762.pdf',
        },
      },
    });
  });

  it('renders post-save folder switcher with OA attribution and moves item on folder selection', async () => {
    await chrome.storage.local.set({
      [STORAGE_KEYS.TOKEN]: 'pp_ext_live',
      [STORAGE_KEYS.PILL_MODE]: 'academic_only',
    });

    mockChrome.runtime.sendMessage.mockImplementation((rawMsg: unknown) => {
      const msg = rawMsg as { action?: string; folderId?: number | null } | undefined;
      if (msg?.action === 'checkDuplicate') {
        return Promise.resolve({ success: true, data: null });
      }
      if (msg?.action === 'savePdf') {
        return Promise.resolve({
          success: true,
          data: {
            id: 77,
            folder: 1,
            folder_name: 'Reading List',
            oa_source: 'PubMed Central',
          },
        });
      }
      if (msg?.action === 'getOwnedFolders') {
        return Promise.resolve({
          success: true,
          data: [
            { id: 1, name: 'Reading List', parent: null, depth: 0, label: 'Reading List', pathLabel: 'Reading List' },
            { id: 2, name: 'Transformers', parent: null, depth: 0, label: 'Transformers', pathLabel: 'Transformers' },
          ],
        });
      }
      if (msg?.action === 'moveItem') {
        return Promise.resolve({
          success: true,
          data: { id: 77, kind: 'document', folder: msg.folderId ?? null, folder_name: 'Transformers' },
        });
      }
      return Promise.resolve({ success: true, data: null });
    });

    const arxivDoc = makeDoc(`<!DOCTYPE html>
      <html>
        <head>
          <meta name="citation_title" content="Attention Is All You Need" />
          <meta name="citation_pdf_url" content="https://arxiv.org/pdf/1706.03762.pdf" />
        </head>
        <body><h1>Attention Is All You Need</h1></body>
      </html>`);

    const handle = await initSavePill(arxivDoc, 'https://arxiv.org/abs/1706.03762');
    expect(handle).not.toBeNull();
    const shadow = arxivDoc.getElementById(PILL_HOST_ID)!.shadowRoot!;

    // Click Save PDF
    shadow.querySelector<HTMLButtonElement>('.pp-main-btn')!.click();
    await vi.waitFor(() => {
      expect(shadow.querySelector('.pp-saved-label')?.textContent).toBe('Saved to Reading List');
    });
    expect(shadow.querySelector('.pp-oa-note')?.textContent).toBe('Open Access via PubMed Central');

    // Click Change ▾ -> loads folders -> click Transformers -> moves item and updates label
    shadow.querySelector<HTMLButtonElement>('.pp-change-btn')!.click();
    await vi.waitFor(() => {
      expect(shadow.querySelectorAll('.pp-folder-item')).toHaveLength(3);
    });

    const folderItems = shadow.querySelectorAll<HTMLButtonElement>('.pp-folder-item');
    folderItems[2].click(); // Transformers

    await vi.waitFor(() => {
      expect(shadow.querySelector('.pp-saved-label')?.textContent).toBe('Saved to Transformers');
    });
    expect(mockChrome.runtime.sendMessage).toHaveBeenCalledWith({
      action: 'moveItem',
      kind: 'document',
      id: 77,
      folderId: 2,
      confirmUnshare: false,
    });
    handle?.unmount();
  });

  it('updates mounted pill live to In PaperPal when PAPERPAL_LIBRARY_UPDATED arrives from Side Panel', async () => {
    const messageListeners: Array<(msg: unknown) => void> = [];
    mockChrome.runtime.onMessage.addListener.mockImplementation((fn: (msg: unknown) => void) => {
      messageListeners.push(fn);
    });

    await chrome.storage.local.set({
      [STORAGE_KEYS.TOKEN]: 'pp_ext_live',
      [STORAGE_KEYS.PILL_MODE]: 'papers_and_articles',
    });
    mockChrome.runtime.sendMessage.mockResolvedValue({ success: true, data: null });

    const doc = makeDoc(`<!DOCTYPE html>
      <html>
        <head>
          <meta property="og:type" content="article" />
          <title>Deep Dive into Distributed Caching</title>
        </head>
        <body>
          <article><p>${'Distributed caching strategies reduce latency significantly. '.repeat(35)}</p></article>
        </body>
      </html>`);
    const handle = await initSavePill(doc, 'https://blog.example.org/deep-dive');
    expect(handle).not.toBeNull();

    const host = doc.getElementById(PILL_HOST_ID)!;
    expect(host.shadowRoot!.querySelector('.pp-main-btn')?.textContent).toContain(
      'Save article to PaperPal'
    );

    for (const listener of messageListeners) {
      listener({
        type: 'PAPERPAL_LIBRARY_UPDATED',
        item: {
          kind: 'article',
          id: 404,
          title: 'Deep Dive into Distributed Caching',
          folder: null,
          url: 'https://blog.example.org/deep-dive',
        },
      });
    }

    expect(host.shadowRoot!.querySelector('.pp-main-btn')?.textContent).toContain('In PaperPal');
    handle?.unmount();
  });
});
