/**
 * Editorial landing page & story-driven interactive guide end-to-end checks
 * (specs/landing-and-guide.md Phase 5):
 * - Landing page split hero + scrollable sections on desktop (1440x900) and phone (390x844)
 *   with zero horizontal overflow, mode tabs, and Light/Sepia/Dark preview switcher
 * - Demo Explorer flow (Landing -> Library -> Viewer): auto-start on clean /library URL,
 *   reactive Inspector celebration, Esc dismiss + toast + Replay tour, ? restart, minimize/expand,
 *   "neural DOOM" semantic search chip, seamless Library -> Viewer transition, [1] citation jump celebration, Back
 *   boundary clamping, Notebook quote-jump celebration, live Sepia preview toggle, completion
 *   clearing the tour, and a stubbed article beside the papers in its folder
 *   (specs/done/extension-showcase-and-demo-articles.md)
 * - New-user flow: warm empty-library state + auto-start guide, dismiss persistence, ? restart,
 *   completion, the top bar's extension button, auto-start on first Viewer open, ? Viewer
 *   restart, and phone ⋯ menu + compact phone dock
 * - Phones: the demo tour is offered ("Take the tour") instead of starting by itself; the
 *   compact dock clamps its copy behind More and docks away from the spotlighted control
 *
 * AI/semantic/demo-paper calls are stubbed via page.route (serving a real seeded PDF for EmbedPDF),
 * so these tests spend zero AI money and never depend on external PDF downloads.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, BASE_URL, collectErrors, openDocument, seed, shownPage, storageState } from './env'

const unexpectedErrors = (errors: string[]) =>
  errors.filter((e) => !e.includes('status of 401 (Unauthorized)'))

const NOW = new Date().toISOString()
const HOUR_AGO = new Date(Date.now() - 3_600_000).toISOString()

const DEMO_FOLDER_HISTORY = 950_001
const DEMO_DOC_REISSUE = 960_001
const DEMO_DOC_GAMENGEN = 960_002
const DEMO_DOC_NUMISMATICS = 960_003
const DEMO_CLIP_PRESERVATION = 970_001
const DEMO_PDF_URL = '/media/e2e/demo-reissue.pdf'

// Real text from page 3 of the seeded reading PDF (seed_e2e.reading_pdf) so citation [1] highlights live text.
const PAGE3_EXCERPT =
  '5. gradient baseline corpus zebrafish retrieval attention transformer embedding gradient baseline ' +
  '6. baseline corpus token retrieval attention transformer embedding gradient baseline corpus'

let cachedReadingPdfBytes: Buffer | null = null

async function getReadingPdfBytes(): Promise<Buffer> {
  if (cachedReadingPdfBytes) return cachedReadingPdfBytes
  const readingId = seed().documents.reading
  const { status, data } = await apiAs<{ file_url?: string; file?: string }>(
    'owner',
    'GET',
    `/library/documents/${readingId}/`,
  )
  expect(status).toBe(200)
  const fileUrl = data.file_url || data.file || ''
  expect(fileUrl).toBeTruthy()
  const absolute = fileUrl.startsWith('http') ? fileUrl : `${BASE_URL}${fileUrl.startsWith('/') ? '' : '/'}${fileUrl}`
  const resp = await fetch(absolute)
  expect(resp.ok).toBe(true)
  cachedReadingPdfBytes = Buffer.from(await resp.arrayBuffer())
  return cachedReadingPdfBytes
}

function makeDemoLibraryIndex() {
  return {
    generated_at: NOW,
    folders: [
      {
        id: DEMO_FOLDER_HISTORY,
        name: 'History & Craft',
        parent: null,
        my_role: 'owner',
        is_shared: false,
        owner_name: null,
        created_at: NOW,
      },
    ],
    documents: [
      {
        id: DEMO_DOC_REISSUE,
        title: 'video-game-reissue-market__demo-video-game-reissue-market.pdf',
        extracted_title: 'Survey of the Video Game Reissue Market in the United States',
        author: 'Phil Salvador',
        publication_year: 2023,
        journal: 'Video Game History Foundation',
        doi: '',
        folder: null,
        created_at: NOW,
        updated_at: NOW,
        my_role: 'owner',
        is_shared: false,
        owner_name: null,
        processing_status: 'completed',
        ai_skipped: false,
        processing_error: '',
        page_count: 6,
        size_bytes: 512_000,
        last_read_at: HOUR_AGO,
        last_read_page: 2,
        annotation_count: 2,
        has_note: true,
      },
      {
        id: DEMO_DOC_GAMENGEN,
        title: 'gamengen__demo-diffusion-game-engines.pdf',
        extracted_title: 'Diffusion Models Are Real-Time Game Engines',
        author: 'Dani Valevski, Yaniv Leviathan, Moab Arar, Shlomi Fruchter',
        publication_year: 2025,
        journal: 'ICLR',
        doi: '',
        folder: null,
        created_at: NOW,
        updated_at: NOW,
        my_role: 'owner',
        is_shared: false,
        owner_name: null,
        processing_status: 'completed',
        ai_skipped: false,
        processing_error: '',
        page_count: 6,
        size_bytes: 640_000,
        last_read_at: null,
        last_read_page: null,
        annotation_count: 1,
        has_note: true,
      },
      {
        id: DEMO_DOC_NUMISMATICS,
        title: 'numismatics__demo-video-game-numismatics.pdf',
        extracted_title: 'Gaming the System: A Numismatic Primer for Video Games',
        author: 'Andrew Reinhard',
        publication_year: 2015,
        journal: 'ANS Magazine',
        doi: '',
        folder: DEMO_FOLDER_HISTORY,
        created_at: NOW,
        updated_at: NOW,
        my_role: 'owner',
        is_shared: false,
        owner_name: null,
        processing_status: 'completed',
        ai_skipped: false,
        processing_error: '',
        page_count: 6,
        size_bytes: 310_000,
        last_read_at: null,
        last_read_page: null,
        annotation_count: 0,
        has_note: false,
      },
    ],
    web_clips: [
      {
        id: DEMO_CLIP_PRESERVATION,
        url: 'https://theconversation.com/why-its-so-hard-to-preserve-videogames-e2e-stub',
        title: 'Saving the past for the future: why videogame preservation matters',
        author: 'James Newman',
        domain: 'theconversation.com',
        site_name: 'The Conversation',
        published_date: '2016-04-01',
        excerpt: 'Videogames are disappearing faster than we can save them.',
        reading_time_minutes: 5,
        folder: DEMO_FOLDER_HISTORY,
        created_at: NOW,
        my_role: 'owner',
        is_shared: false,
        owner_name: null,
        processing_status: 'completed',
        has_embeddings: true,
      },
    ],
  }
}

async function stubDemoWorkspace(page: Page) {
  const pdfBytes = await getReadingPdfBytes()
  const demoIndex = makeDemoLibraryIndex()
  const reissueSummary = demoIndex.documents[0]
  const searchQueries: Array<Record<string, unknown>> = []

  await page.route(`**${DEMO_PDF_URL}`, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/pdf', body: pdfBytes }),
  )

  await page.route('**/library/index/', (route: Route) =>
    route.fulfill({ status: 200, json: demoIndex }),
  )

  await page.route('**/library/documents/semantic_search/', (route: Route) => {
    searchQueries.push((route.request().postDataJSON() ?? {}) as Record<string, unknown>)
    return route.fulfill({
      status: 200,
      json: {
        count: 1,
        documents: [
          {
            id: DEMO_DOC_GAMENGEN,
            title: demoIndex.documents[1].title,
            extracted_title: demoIndex.documents[1].extracted_title,
            author: demoIndex.documents[1].author,
            publication_year: 2025,
            page_count: 6,
            folder_path: '',
            created_at: NOW,
            similarity_score: 0.91,
            best_page: 1,
            matching_chunks: [
              {
                text: 'GameNGen simulates the classic game DOOM in real time at over 20 frames per second on a single TPU.',
                page_number: 1,
              },
            ],
          },
        ],
        web_clips: [],
      },
    })
  })

  await page.route(`**/library/documents/${DEMO_DOC_REISSUE}/`, (route: Route) =>
    route.fulfill({
      status: 200,
      json: {
        ...reissueSummary,
        file: DEMO_PDF_URL,
        file_url: DEMO_PDF_URL,
        mime: 'application/pdf',
        owner: 'demo',
        summary: 'Only 13.27% of classic US video games released before 2010 remain commercially available.',
        key_terms: ['reissue market', 'video game preservation', 'abandonware'],
        technical_terms: ['reissue market', 'orphan works'],
        was_ocr_processed: false,
        processing_progress: 100,
      },
    }),
  )

  await page.route(`**/library/documents/${DEMO_DOC_REISSUE}/reading-state/`, (route: Route) =>
    route.fulfill({
      status: 200,
      json: { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 },
    }),
  )

  await page.route(`**/library/annotations/?document_id=${DEMO_DOC_REISSUE}*`, (route: Route) =>
    route.fulfill({ status: 200, json: [] }),
  )

  await page.route('**/library/ai-conversations/?document=*', (route: Route) => {
    const url = new URL(route.request().url())
    if (url.searchParams.get('document') === String(DEMO_DOC_REISSUE)) {
      return route.fulfill({
        status: 200,
        json: [
          {
            id: 7701,
            user: { id: 999, username: 'demo', first_name: 'Demo', last_name: '' },
            document: DEMO_DOC_REISSUE,
            user_question: 'How much of classic video game history is still in print?',
            ai_response:
              'Only **13.27%** of classic US video games remain commercially available, meaning roughly 87% are out of print [1].',
            page_reference: 3,
            cited_text: '',
            sources: [{ index: 1, page: 3, text: PAGE3_EXCERPT }],
            ai_model: 'deepseek/deepseek-v4.1-flash',
            token_count: 140,
            created_at: NOW,
          },
        ],
      })
    }
    return route.fulfill({ status: 200, json: [] })
  })

  await page.route(`**/library/documents/${DEMO_DOC_REISSUE}/note/`, (route: Route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as { content: Record<string, unknown> }
      return route.fulfill({
        status: 200,
        json: {
          id: 8801,
          document: DEMO_DOC_REISSUE,
          content: body.content,
          content_text: 'Preservation notes',
          created_at: NOW,
          updated_at: NOW,
        },
      })
    }
    return route.fulfill({
      status: 200,
      json: {
        id: 8801,
        document: DEMO_DOC_REISSUE,
        content: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Key takeaway from the reissue market survey:' }],
            },
            {
              type: 'annotationQuote',
              attrs: {
                annotationId: 'demo-quote-1',
                pageIndex: 1,
                rect: { x: 72, y: 100, width: 320, height: 18 },
                kind: 'highlight',
                color: '#F5C451',
                quote: '87% of classic US video games are critically endangered.',
                comment: 'Baseline preservation stat',
                author: 'Demo',
              },
            },
          ],
        },
        content_text: 'Key takeaway from the reissue market survey',
        created_at: NOW,
        updated_at: NOW,
      },
    })
  })

  return { searchQueries }
}

test.describe('Landing page editorial layout & theme preview', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('renders split hero, scrollable story, and Light/Sepia/Dark preview cleanly on desktop and phone', async ({ page }) => {
    const errors = collectErrors(page)

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/login')

    // Above-the-fold split hero + subtle demo tour cue
    await expect(page.getByRole('heading', { name: /quieter place to read research/i })).toBeVisible()
    await expect(page.getByText(/guided tour/i)).toBeVisible()
    await expect(page.getByText(/no sign-up · 9 papers & 3 articles · resets nightly/i)).toBeVisible()
    // Editorial Ink hero CTA: no icons or sheen, just the label
    const heroDemo = page.getByTestId('hero-demo-button')
    await expect(heroDemo).toHaveText('Try the demo')
    await expect(heroDemo.locator('svg')).toHaveCount(0)
    await expect(page.locator('.pp-demo-sheen')).toHaveCount(0)

    // Hero viewer preview tabs + 3-dot Light/Sepia/Dark preview switcher
    const preview = page.getByLabel('PaperPal viewer preview')
    await expect(preview).toBeVisible()
    const previewPanel = page.locator('[data-preview-theme]')

    await page.getByRole('radio', { name: 'Sepia reader preview' }).click()
    await expect(previewPanel).toHaveAttribute('data-preview-theme', 'sepia')
    await page.getByRole('radio', { name: 'Dark reader preview' }).click()
    await expect(previewPanel).toHaveAttribute('data-preview-theme', 'dark')
    await page.getByRole('radio', { name: 'Light reader preview' }).click()
    await expect(previewPanel).toHaveAttribute('data-preview-theme', 'light')

    for (const tab of ['Ask & Cite', 'Annotate', 'Notebook']) {
      await page.getByRole('tab', { name: tab }).click()
      await expect(page.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true')
    }

    // Below-the-fold editorial sections: 3-Act workflow, Chrome extension, Demo Library shelf, Craft & Privacy bento, Closing CTA
    await expect(page.getByRole('heading', { name: /three quiet steps/i })).toBeVisible()
    await page.getByRole('navigation', { name: 'Landing navigation' }).getByRole('link', { name: 'Extension' }).click()
    const extension = page.locator('#extension')
    await expect(extension.getByRole('heading', { name: /save papers and articles as you browse/i })).toBeInViewport()
    await expect(page.getByTestId('extension-download-link')).toHaveAttribute('href', /\/releases\/latest$/)
    await expect(page.getByTestId('extension-download-link')).toHaveAttribute('target', '_blank')
    await expect(extension.getByRole('img', { name: /chrome side panel/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /twelve open-licensed reads/i })).toBeVisible()
    await expect(page.getByText(/act now to preserve our disappearing videogame culture/i)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Editorial Article Reader' })).toBeVisible()
    await expect(page.getByText(/survey of the video game reissue market/i).first()).toBeVisible()
    await expect(page.getByText(/diffusion models are real-time game engines/i).first()).toBeVisible()
    await expect(page.getByRole('heading', { name: /built on real pdf standards/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /ready for a calmer reading workflow/i })).toBeVisible()

    // Zero horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      root: Boolean(
        document.querySelector('[data-landing-page]') &&
          document.querySelector('[data-landing-page]')!.scrollWidth >
            document.querySelector('[data-landing-page]')!.clientWidth,
      ),
    }))
    expect(desktopOverflow).toEqual({ doc: false, root: false })

    // Phone viewport (390x844): zero horizontal overflow and Sepia preview still works
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByTestId('extension-download-link').scrollIntoViewIfNeeded()
    await expect(page.getByTestId('extension-download-link')).toBeInViewport()
    await expect(preview).toBeVisible()
    await page.getByRole('radio', { name: 'Sepia reader preview' }).click()
    await expect(previewPanel).toHaveAttribute('data-preview-theme', 'sepia')
    const phoneOverflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      root: Boolean(
        document.querySelector('[data-landing-page]') &&
          document.querySelector('[data-landing-page]')!.scrollWidth >
            document.querySelector('[data-landing-page]')!.clientWidth,
      ),
    }))
    expect(phoneOverflow).toEqual({ doc: false, root: false })

    expect(unexpectedErrors(errors)).toEqual([])
  })
})

test.describe('Demo interactive guide — Landing -> Library -> Viewer', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('walks through full demo tour with dismiss/restart, semantic search, citation jump, quote jump & Sepia preview', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    const { searchQueries } = await stubDemoWorkspace(page)

    await page.goto('/login')
    await page.getByRole('button', { name: /try the demo/i }).click()

    // Clean /library URL and auto-started Beat 1
    await expect(page).toHaveURL(/\/library$/)
    const card = page.getByTestId('guide-card')
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('data-guide-track', 'demo')
    await expect(card).toHaveAttribute('data-guide-step', 'demo-1-archive')
    await expect(page.getByTestId('guide-spotlight')).toHaveAttribute('data-guide-target', 'library-list')

    // Non-blocking: card sits strictly below the top bar so Account menu & controls remain clickable
    const [headerBox, cardBox] = await Promise.all([
      page.locator('header').first().boundingBox(),
      card.boundingBox(),
    ])
    expect(headerBox).not.toBeNull()
    expect(cardBox).not.toBeNull()
    expect(cardBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height)

    // Reactive Beat 1: clicking a paper row body opens the Inspector and triggers celebration
    await page.locator(`[data-row-key="doc:${DEMO_DOC_REISSUE}"]`).click({ position: { x: 6, y: 6 } })
    await expect(page.getByRole('complementary', { name: 'Details inspector' })).toBeVisible()
    await expect(page.getByTestId('guide-celebration')).toContainText(/opened the inspector/i)

    // Dismiss via Escape -> hides card, shows anchored pause callout under ?, reveals Replay tour in demo banner
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)
    const pauseNotice = page.getByTestId('guide-pause-notice')
    await expect(pauseNotice).toBeVisible()
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-anchor', 'help')
    await expect(pauseNotice).toContainText(/tour paused/i)
    await expect(page.getByTestId('demo-banner').getByRole('button', { name: /replay tour/i })).toBeVisible()

    // Restart from the ? Help & guide button in Library top bar
    await page.getByRole('button', { name: 'Help and guide' }).click()
    await page.getByRole('button', { name: 'Interactive guide' }).click()
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-1-archive')

    // Beat 2: Search by Meaning -> click "Try searching: neural DOOM"
    // Hides Beat 2 while search loads, then auto-advances straight to Beat 3 once results appear!
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-2-search')
    await page.getByTestId('guide-action-demo-search').click()
    await expect.poll(() => searchQueries.length).toBe(1)
    expect(searchQueries[0]).toMatchObject({ query: 'neural DOOM' })
    await expect(page.getByText(/GameNGen simulates the classic game DOOM/i)).toBeVisible()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-3-open')
    await expect(card.getByLabel('Step 3 of 3')).toBeVisible()

    // Back returns to Beat 2 and clears the semantic search results so the app matches the beat.
    await page.getByTestId('guide-back').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-2-search')
    await expect(page.getByText(/GameNGen simulates the classic game DOOM/i)).toHaveCount(0)
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-3-open')

    // "Open Reissue Market ->" transitions seamlessly to Viewer Chapter 2!
    await page.getByTestId('guide-next').click()
    await expect(page).toHaveURL(new RegExp(`/doc/${DEMO_DOC_REISSUE}$`))

    // Chapter 2 Beat 4: AI Answers with Receipts (AI panel auto-opens)
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card).toHaveAttribute('data-guide-step', 'demo-4-ai')
    await expect(card.getByLabel('Step 1 of 5')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-guide-inline', 'ai-citation')
    await expect(page.getByTestId('guide-back')).toHaveCount(0)

    const aiPanel = page.getByRole('complementary', { name: 'Ask PaperPal' })
    await expect(aiPanel).toBeVisible()
    const citationBtn = aiPanel.locator('[data-guide="ai-citation"]').first()
    await expect(citationBtn).toBeVisible()
    await citationBtn.click()
    await expect(page.getByTestId('guide-celebration')).toContainText(/jumped right to the source/i)
    await expect.poll(() => shownPage(page)).toBe(3)

    // Beat 5: Think in Color & Collaborate (Annotations tab auto-opens) + verify Back works inside Chapter 2
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-5-annotate')
    await expect(page.getByRole('complementary', { name: 'Annotations' })).toBeVisible()
    await expect(page.locator('html')).not.toHaveAttribute('data-guide-inline', /.+/)
    await page.getByTestId('guide-back').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-4-ai')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-5-annotate')

    // Beat 6: Private Notebook with Live Quotes (Notes tab auto-opens; clicking quote card reacts)
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-6-notes')
    await expect(page.locator('html')).toHaveAttribute('data-guide-inline', 'note-quote')
    const notesPanel = page.getByRole('complementary', { name: 'Notes' })
    await expect(notesPanel).toBeVisible()
    const quoteCard = notesPanel.locator('[data-guide="note-quote"]').first()
    await expect(quoteCard).toBeVisible()
    await quoteCard.getByRole('button', { name: /jump to page 2/i }).click()
    await expect(page.getByTestId('guide-celebration')).toContainText(/jumped straight back to the passage/i)
    await expect.poll(() => shownPage(page)).toBe(2)

    // Beat 7: Reading Comfort & Power Tools -> 3-row stacked checklist starts grey, 1-click shortcuts toggle live,
    // and each row stays green for the tour even after toggling off / closing dialogs / stepping Back & Next.
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-7-comfort')
    const sepiaBtn = page.getByTestId('guide-action-toggle-sepia')
    const focusBtn = page.getByTestId('guide-action-toggle-focus')
    const exportBtn = page.getByTestId('guide-action-open-export')
    await expect(sepiaBtn).toHaveAttribute('data-completed', 'false')
    await expect(focusBtn).toHaveAttribute('data-completed', 'false')
    await expect(exportBtn).toHaveAttribute('data-completed', 'false')

    await sepiaBtn.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await expect(sepiaBtn).toHaveAttribute('data-completed', 'true')
    await expect(sepiaBtn).toContainText(/switch back/i)
    await sepiaBtn.click()
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'sepia')
    await expect(sepiaBtn).toHaveAttribute('data-completed', 'true')

    await focusBtn.click()
    await expect(focusBtn).toHaveAttribute('data-completed', 'true')
    await expect(focusBtn).toContainText(/exit/i)
    await focusBtn.click()
    await expect(focusBtn).toHaveAttribute('data-completed', 'true')

    await exportBtn.click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(card).toHaveAttribute('data-guide-step', 'demo-7-comfort')
    await expect(sepiaBtn).toHaveAttribute('data-completed', 'true')
    await expect(focusBtn).toHaveAttribute('data-completed', 'true')
    await expect(exportBtn).toHaveAttribute('data-completed', 'true')

    // Stepping Back to Beat 6 and returning preserves green ticks across the tour
    await page.getByTestId('guide-back').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-6-notes')
    await expect(page.getByTestId('guide-celebration')).toContainText(/jumped straight back to the passage/i)
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-7-comfort')
    await expect(sepiaBtn).toHaveAttribute('data-completed', 'true')
    await expect(focusBtn).toHaveAttribute('data-completed', 'true')
    await expect(exportBtn).toHaveAttribute('data-completed', 'true')

    // Beat 8: Tour Complete -> "Keep exploring" clears active tour & persists completion
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-8-done')
    await expect(card).toContainText(/9 papers and 3 web articles/i)
    await expect(page.getByTestId('guide-action-sign-in-own')).toBeVisible()
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveCount(0)

    const savedDemo = await page.evaluate(() => JSON.parse(sessionStorage.getItem('pp-guide:demo:v1') || '{}'))
    expect(savedDemo).toMatchObject({ active: false, completed: true, dismissed: false })

    // Returning to /library keeps tour cleared (does not auto-restart; Back preserves search context)
    await page.getByRole('link', { name: 'Back to library' }).click()
    await expect(page).toHaveURL(/\/library(\?.*)?$/)
    await expect(card).toHaveCount(0)

    // Papers and the saved article live together in the folder, with the All · Papers · Articles pill
    await page.goto(`/library/f/${DEMO_FOLDER_HISTORY}`)
    await expect(page.locator(`[data-row-key="webclip:${DEMO_CLIP_PRESERVATION}"]`)).toBeVisible()
    await expect(page.locator(`[data-row-key="doc:${DEMO_DOC_NUMISMATICS}"]`)).toBeVisible()
    await expect(page.getByTestId('type-filter-pill')).toBeVisible()
    await expect(card).toHaveCount(0)

    expect(unexpectedErrors(errors)).toEqual([])
  })

  test('auto-pauses on off-script actions and anchors the Resume callout directly beneath ?', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await stubDemoWorkspace(page)

    await page.goto('/login')
    await page.getByRole('button', { name: /try the demo/i }).click()
    await expect(page).toHaveURL(/\/library$/)

    const card = page.getByTestId('guide-card')
    const pauseNotice = page.getByTestId('guide-pause-notice')
    await expect(card).toHaveAttribute('data-guide-step', 'demo-1-archive')

    // Move to Beat 2 (Search) and click a row directly instead of searching -> auto-pauses under Library's ?
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-2-search')
    await page.locator(`[data-row-key="doc:${DEMO_DOC_REISSUE}"]`).click({ position: { x: 6, y: 6 } })

    await expect(card).toHaveCount(0)
    await expect(pauseNotice).toBeVisible()
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-reason', 'auto')
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-anchor', 'help')

    // Resume picks back up right on Beat 2 (not reset to Beat 1)
    await page.getByTestId('guide-pause-resume').click()
    await expect(pauseNotice).toHaveCount(0)
    await expect(card).toHaveAttribute('data-guide-step', 'demo-2-search')

    // Opening a paper directly from Beat 2 (skipping Beat 3) does NOT hijack the Viewer:
    // it auto-pauses and anchors the callout right underneath the Viewer's ? button!
    await page.locator(`[data-row-key="doc:${DEMO_DOC_REISSUE}"] a`).first().click()
    await expect(page).toHaveURL(new RegExp(`/doc/${DEMO_DOC_REISSUE}$`))
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(card).toHaveCount(0)
    await expect(pauseNotice).toBeVisible({ timeout: 10_000 })
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-reason', 'auto')
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-anchor', 'help')
    await expect(pauseNotice).toContainText(/continue the reader tour/i)

    // Verify callout is anchored directly beneath the Viewer top bar's ? button
    const [helpBox, noticeBox] = await Promise.all([
      page.locator('[data-topbar]').getByRole('button', { name: 'Help and guide' }).boundingBox(),
      pauseNotice.boundingBox(),
    ])
    expect(helpBox).not.toBeNull()
    expect(noticeBox).not.toBeNull()
    expect(noticeBox!.y).toBeGreaterThanOrEqual(helpBox!.y + helpBox!.height)
    expect(noticeBox!.y - (helpBox!.y + helpBox!.height)).toBeLessThan(24)

    // Clicking Resume starts Chapter 2 (Beat 4: AI)
    await page.getByTestId('guide-pause-resume').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-4-ai', { timeout: 10_000 })

    // Manually switching away from AI to Notes on Beat 4 auto-pauses cleanly beneath Viewer's ?
    await page.locator('[data-guide="panel-switcher"]').getByRole('button', { name: 'Notes' }).click()
    await expect(card).toHaveCount(0)
    await expect(pauseNotice).toBeVisible()
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-reason', 'auto')
    await expect(pauseNotice).toHaveAttribute('data-guide-pause-anchor', 'help')

    expect(unexpectedErrors(errors)).toEqual([])
  })

  test('clears an existing pause notice when navigating Library -> Viewer and fades out on timeout', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await stubDemoWorkspace(page)

    await page.goto('/login')
    await page.getByRole('button', { name: /try the demo/i }).click()
    await expect(page).toHaveURL(/\/library$/)

    const card = page.getByTestId('guide-card')
    const pauseNotice = page.getByTestId('guide-pause-notice')
    await expect(card).toHaveAttribute('data-guide-step', 'demo-1-archive')

    // Dismiss the Library tour manually so the pause notice appears beneath Library's ?
    await card.getByRole('button', { name: 'Dismiss guide' }).click()
    await expect(card).toHaveCount(0)
    await expect(pauseNotice).toBeVisible()

    // Immediately open a paper while the Library pause notice is still showing ->
    // the stale Library notice must clear on navigation to Viewer (not linger at stale coordinates).
    await page.locator(`[data-row-key="doc:${DEMO_DOC_REISSUE}"] a`).first().click()
    await expect(page).toHaveURL(new RegExp(`/doc/${DEMO_DOC_REISSUE}$`))
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(pauseNotice).toHaveCount(0)

    // Going back to Library should not resurrect the cleared pause notice.
    await page.goBack()
    await expect(page).toHaveURL(/\/library$/)
    await expect(pauseNotice).toHaveCount(0)

    // Restart from ? and dismiss again, then let the 6 s timer run -> fades out and unmounts cleanly.
    await page.getByRole('button', { name: 'Help and guide' }).click()
    await page.getByRole('button', { name: 'Interactive guide' }).click()
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: 'Dismiss guide' }).click()
    await expect(pauseNotice).toBeVisible()
    // Move pointer away from the top-right callout so hover does not pause the timer.
    await page.mouse.move(10, 10)
    const sawFadePromise = page.evaluate(
      () =>
        new Promise<boolean>((resolve) => {
          const el = document.querySelector('[data-testid="guide-pause-notice"]')
          if (!el) return resolve(false)
          if (el.getAttribute('data-guide-fading') === 'true') return resolve(true)
          const obs = new MutationObserver(() => {
            if (el.getAttribute('data-guide-fading') === 'true') {
              obs.disconnect()
              resolve(true)
            } else if (!document.contains(el)) {
              obs.disconnect()
              resolve(false)
            }
          })
          obs.observe(document.body, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['data-guide-fading'],
          })
          window.setTimeout(() => {
            obs.disconnect()
            resolve(false)
          }, 8_000)
        }),
    )
    await expect(pauseNotice).toHaveCount(0, { timeout: 8_000 })
    expect(await sawFadePromise).toBe(true)

    expect(unexpectedErrors(errors)).toEqual([])
  })
})

test.describe('New-user interactive guide — empty Library & first Viewer', () => {
  test.use({ storageState: storageState('owner') })

  test('shows warm empty-library guide, respects dismiss, restarts from ? in Library and Viewer, and supports phone ⋯ menu', async ({ page }) => {
    const errors = collectErrors(page)
    const ownerId = seed().userIds.owner
    const guideKey = `pp-guide:v1:${ownerId}`

    await page.setViewportSize({ width: 1280, height: 860 })

    // Stub an empty library index so the owner behaves like a brand-new OAuth account
    await page.route('**/library/index/', (route: Route) =>
      route.fulfill({
        status: 200,
        json: { generated_at: NOW, folders: [], documents: [] },
      }),
    )

    // Clear the seeded localStorage flag on the same origin before opening /library
    await page.goto('/privacy')
    await page.evaluate((k) => {
      localStorage.removeItem(k)
      sessionStorage.removeItem('pp-guide:demo:v1')
    }, guideKey)

    await page.goto('/library')

    // Warm editorial empty state + auto-started New-User Library Track
    await expect(page.getByRole('heading', { name: /your reading desk is ready/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /connect chrome extension/i })).toBeVisible()

    const card = page.getByTestId('guide-card')
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('data-guide-track', 'new-user-library')
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-1-upload')

    // Dismiss via × button -> hides card, shows anchored pause callout under ?, persists dismissed: true
    await card.getByRole('button', { name: 'Dismiss guide' }).click()
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId('guide-pause-notice')).toContainText(/tour paused/i)

    // Reloading does NOT nag the user again, and "Take a quick tour" appears in empty state
    await page.reload()
    await expect(page.getByRole('heading', { name: /your reading desk is ready/i })).toBeVisible()
    await expect(card).toHaveCount(0)
    await expect(page.getByRole('button', { name: /take a quick tour/i })).toBeVisible()

    // Restart from ? Help & guide popover and walk all 3 Library beats
    await page.getByRole('button', { name: 'Help and guide' }).click()
    await page.getByRole('button', { name: 'Interactive guide' }).click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-1-upload')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-2-organize')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-3-search')
    await expect(page.getByTestId('guide-next')).toHaveText(/done/i)
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveCount(0)

    const afterLib = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), guideKey)
    expect(afterLib).toEqual({ libraryDone: true, viewerDone: false, dismissed: false })

    // The finished guide stays closed; the top bar's puzzle (no extension in this browser)
    // shows the install steps, and so does the empty library's extension link
    await page.getByTestId('extension-button').click()
    await expect(page.getByTestId('extension-popover')).toHaveAttribute('data-view', 'install')
    await expect(page.getByTestId('install-extension-card')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('extension-popover')).toHaveCount(0)
    await page.getByRole('button', { name: /connect chrome extension/i }).click()
    await expect(page.getByTestId('extension-popover')).toHaveAttribute('data-view', 'install')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: /your reading desk is ready/i })).toBeVisible()
    await expect(card).toHaveCount(0)

    // Open a real seeded PDF -> First-Paper Viewer Quick-Start auto-triggers
    await page.route('**/library/ai-conversations/?document=*', (route: Route) =>
      route.fulfill({ status: 200, json: [] }),
    )
    await openDocument(page, seed().documents.reading)
    await expect(card).toBeVisible({ timeout: 15_000 })
    await expect(card).toHaveAttribute('data-guide-track', 'new-user-viewer')
    await expect(card).toHaveAttribute('data-guide-step', 'new-viewer-1-annotate')

    // Step through all 4 Viewer beats & complete (verify Sepia already active starts pre-checked green)
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-viewer-2-ai')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-viewer-3-notes')
    await page.locator('[data-guide="viewer-more"]').click()
    await page.getByRole('menuitem', { name: /theme/i }).hover()
    await page.getByRole('menuitemradio', { name: /sepia/i }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-viewer-4-comfort')
    const newUserSepiaBtn = page.getByTestId('guide-action-toggle-sepia')
    await expect(newUserSepiaBtn).toHaveAttribute('data-completed', 'true')
    await expect(newUserSepiaBtn).toContainText(/switch back/i)
    await newUserSepiaBtn.click()
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'sepia')
    await expect(newUserSepiaBtn).toHaveAttribute('data-completed', 'true')
    await expect(newUserSepiaBtn).toContainText(/preview/i)
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveCount(0)

    const afterViewer = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), guideKey)
    expect(afterViewer).toEqual({ libraryDone: true, viewerDone: true, dismissed: false })

    // Restart from Viewer ? Help & guide popover, then dismiss with Escape
    await page.locator('[data-topbar]').getByRole('button', { name: 'Help and guide' }).click()
    await page.getByRole('button', { name: 'Start viewer guide' }).click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-viewer-1-annotate')
    await page.keyboard.press('Escape')
    await expect(card).toHaveCount(0)

    // Close the auto-opened Notes panel before switching to phone viewport (otherwise it becomes a phone sheet)
    await page.getByRole('complementary', { name: 'Notes' }).getByRole('button', { name: 'Close panel' }).click()

    // On phone viewport (390x844), ? is hidden in top bar and Start viewer guide lives inside ⋯ menu -> renders phone dock
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.locator('[data-topbar]').getByRole('button', { name: 'Help and guide' })).toHaveCount(0)
    await page.locator('[data-topbar]').getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: /start viewer guide/i }).click()
    await expect(card).toBeVisible()
    await expect(card).toHaveAttribute('data-guide-step', 'new-viewer-1-annotate')

    // Phone dock card stays cleanly inside viewport width, compact, and docks under the top bar
    // because this beat spotlights the tool pill at the bottom of the screen
    const phoneCardBox = await card.boundingBox()
    expect(phoneCardBox).not.toBeNull()
    expect(phoneCardBox!.x).toBeGreaterThanOrEqual(0)
    expect(phoneCardBox!.x + phoneCardBox!.width).toBeLessThanOrEqual(390)
    expect(phoneCardBox!.height).toBeLessThan(844 * 0.35)
    await expect(card).toHaveAttribute('data-guide-dock', 'top')
    const spotlight = page.getByTestId('guide-spotlight')
    await expect(spotlight).toHaveAttribute('data-guide-target', 'viewer-dock')
    const pillBox = await spotlight.boundingBox()
    expect(phoneCardBox!.y + phoneCardBox!.height).toBeLessThanOrEqual(pillBox!.y)

    expect(errors).toEqual([])
  })

  test('celebrates upload on Beat 1, sidebar exploration on Beat 2, and ticks then fades out after searching on Beat 3', async ({ page }) => {
    const errors = collectErrors(page)
    const ownerId = seed().userIds.owner
    const guideKey = `pp-guide:v1:${ownerId}`

    await page.setViewportSize({ width: 1280, height: 860 })
    await page.route('**/library/index/', (route: Route) =>
      route.fulfill({
        status: 200,
        json: { generated_at: NOW, folders: [], documents: [], web_clips: [] },
      }),
    )
    await page.route('**/library/documents/', (route: Route) => {
      if (route.request().method() === 'POST') {
        return route.fulfill({
          status: 201,
          json: {
            id: 9901,
            title: 'sample.pdf',
            processing_status: 'pending',
            size_bytes: 1024,
            created_at: NOW,
          },
        })
      }
      return route.continue()
    })
    await page.route('**/library/documents/processing_statuses/*', (route: Route) =>
      route.fulfill({ status: 200, json: { statuses: {}, missing: [] } }),
    )

    await page.goto('/privacy')
    await page.evaluate((k) => {
      localStorage.removeItem(k)
      sessionStorage.removeItem('pp-guide:demo:v1')
    }, guideKey)

    await page.goto('/library')
    const card = page.getByTestId('guide-card')
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-1-upload')

    // Beat 1: uploading a PDF ticks green instead of pausing the tour
    const fileInput = page.locator('input[type="file"][accept*="pdf"]').first()
    await fileInput.setInputFiles({
      name: 'sample.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    })
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-1-upload')
    await expect(page.getByTestId('guide-celebration')).toContainText(/upload started/i)
    await expect(page.getByTestId('guide-pause-notice')).toHaveCount(0)

    // Beat 2: checking sidebar sections (Shared with me / Continue reading) ticks green instead of pausing
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-2-organize')
    await page.getByRole('navigation', { name: 'Library navigation' }).getByText('Shared with me').click()
    await expect(page).toHaveURL(/\/library\/shared$/)
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-2-organize')
    await expect(page.getByTestId('guide-celebration')).toContainText(/exploring your library views/i)
    await page.getByRole('navigation', { name: 'Library navigation' }).getByText('Continue reading').click()
    await expect(page).toHaveURL(/\/library\/reading$/)
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-2-organize')
    await expect(page.getByTestId('guide-pause-notice')).toHaveCount(0)

    // Beat 3: typing a non-empty query ticks green and then slowly vanishes & completes the library tour
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'new-lib-3-search')
    await page.locator('[data-guide="library-search"] input').fill('attention')
    await expect(page.getByTestId('guide-celebration')).toContainText(/search ready/i, { timeout: 3000 })
    await expect(card).toHaveCount(0, { timeout: 5000 })

    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), guideKey)
    expect(saved).toEqual({ libraryDone: true, viewerDone: false, dismissed: false })

    expect(errors).toEqual([])
  })
})

test.describe('Interactive guide on phones', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  async function demoLoginOnPhone(page: Page) {
    await page.setViewportSize({ width: 390, height: 844 })
    await stubDemoWorkspace(page)
    await page.goto('/login')
    await page.getByTestId('hero-demo-button').click()
    await expect(page).toHaveURL(/\/library$/)
  }

  test('offers the demo tour instead of starting it, then runs it in a compact dock', async ({ page }) => {
    const errors = collectErrors(page)
    await demoLoginOnPhone(page)

    const offer = page.getByTestId('guide-offer')
    const card = page.getByTestId('guide-card')
    await expect(offer).toBeVisible()
    await expect(offer).toContainText(/new here\? take the tour/i)
    await expect(card).toHaveCount(0)
    // Nothing is saved until the visitor says yes
    expect(await page.evaluate(() => sessionStorage.getItem('pp-guide:demo:v1'))).toBeNull()

    await offer.getByTestId('guide-offer-start').click()
    await expect(offer).toHaveCount(0)
    await expect(card).toHaveAttribute('data-guide-step', 'demo-1-archive')
    await expect(card).toHaveAttribute('data-guide-dock', 'bottom')
    await expect(card).toContainText(/tour · 1 of 3/i)

    // Compact: inside the screen, well under half its height, copy clamped behind More
    const box = await card.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    expect(box!.height).toBeLessThan(844 * 0.35)
    const more = card.getByTestId('guide-more')
    await expect(more).toHaveText('More')
    await more.click()
    await expect(more).toHaveText('Less')
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    expect((await card.boundingBox())!.height).toBeGreaterThan(box!.height)

    // Next clamps the next beat's copy again; Back is an icon button
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-2-search')
    await expect(card.getByTestId('guide-more')).toHaveText('More')
    await expect(page.getByTestId('guide-back')).toHaveAccessibleName('Back')

    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('pp-guide:demo:v1') || '{}'))
    expect(saved).toMatchObject({ active: true, stepIndex: 1 })

    // Into the reader: the first beat's card offers to open the AI panel (panels don't open by
    // themselves on phones); with the sheet open the tour is a slim bar above it, and Next moves
    // the sheet to the next beat's panel, then closes it for a beat about the top bar
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-3-open')
    await page.getByTestId('guide-next').click()
    await expect(page).toHaveURL(new RegExp(`/doc/${DEMO_DOC_REISSUE}$`))
    await expect(card).toHaveAttribute('data-guide-step', 'demo-4-ai', { timeout: 15_000 })
    await expect(card).toHaveAttribute('data-guide-dock', 'bottom')
    await page.getByTestId('guide-action-open-panel-ai').click()
    await expect(card).toHaveAttribute('data-guide-dock', 'sheet')
    const barBox = await card.boundingBox()
    const sheetBox = await page.getByRole('region', { name: 'Side panel' }).boundingBox()
    expect(barBox!.y + barBox!.height).toBeLessThanOrEqual(sheetBox!.y)

    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-5-annotate')
    await expect(card).toHaveAttribute('data-guide-dock', 'sheet')
    await expect(page.getByRole('region', { name: 'Side panel' }).getByRole('tab', { name: /annotations/i })).toHaveAttribute('aria-selected', 'true')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-6-notes')
    await page.getByTestId('guide-next').click()
    await expect(card).toHaveAttribute('data-guide-step', 'demo-7-comfort')
    await expect(page.getByRole('region', { name: 'Side panel' })).toHaveCount(0)
    await expect(card).not.toHaveAttribute('data-guide-dock', 'sheet')
    await expect(card.getByTestId('guide-more')).toHaveText('More')

    expect(unexpectedErrors(errors)).toEqual([])
  })

  test('declining the offer is remembered, and the tour still starts by hand', async ({ page }) => {
    const errors = collectErrors(page)
    await demoLoginOnPhone(page)

    const offer = page.getByTestId('guide-offer')
    await expect(offer).toBeVisible()
    await offer.getByTestId('guide-offer-dismiss').click()
    await expect(offer).toHaveCount(0)
    const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem('pp-guide:demo:v1') || '{}'))
    expect(saved).toMatchObject({ active: false, dismissed: true })

    // A reload doesn't offer it again
    await page.reload()
    await expect(page.locator('[data-row-key]').first()).toBeVisible()
    await expect(offer).toHaveCount(0)
    await expect(page.getByTestId('guide-card')).toHaveCount(0)

    // Replay tour from the demo banner starts it straight away
    await page.getByTestId('demo-banner').getByRole('button', { name: /replay tour/i }).click()
    await expect(page.getByTestId('guide-card')).toHaveAttribute('data-guide-step', 'demo-1-archive')

    expect(unexpectedErrors(errors)).toEqual([])
  })
})
