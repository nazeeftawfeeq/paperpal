/**
 * The shell and the AI tab (specs/viewer.md Phase 3, first part): the quieter top bar with its
 * ⋯ menu and filled Share, the right icon rail that switches the panel, and AI answers in
 * Markdown with inline numbered citations that show their passage. Every AI call is stubbed with
 * `page.route`, so these tests spend no AI money: they check what the viewer does with an answer,
 * not the answer.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, collectErrors, firstPage, openDocument, seed, shownPage, storageState, type Role } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

/** The reading document opened at its first page, once the saved position is applied. */
async function open(page: Page, role: Role = 'owner') {
  const { status } = await apiAs(role, 'PUT', `/library/documents/${seed().documents.reading}/reading-state/`, FRESH)
  expect(status).toBe(200)
  await openDocument(page, seed().documents.reading)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

// Lines 5 and 6 of page 3 of the seeded reading PDF (seed_e2e.reading_pdf): line 5 has "zebrafish".
const PAGE3_EXCERPT =
  '5. gradient baseline corpus zebrafish retrieval attention transformer embedding gradient baseline ' +
  '6. baseline corpus token retrieval attention transformer embedding gradient baseline corpus'
const ANSWER = [
  'The paper reports **two findings**:',
  '',
  '- Zebrafish appear early in the corpus [1].',
  '- The baseline holds up [2]. A made-up source is dropped [9].',
].join('\n')

interface AskBody {
  document_id: number
  query: string
  quote?: string
}

/** Stub the AI tab's API: an empty history, and `ask_ai` answering with ANSWER. Returns the questions sent. */
async function stubAI(page: Page): Promise<AskBody[]> {
  const asked: AskBody[] = []
  await page.route('**/library/ai-conversations/?document=*', (route: Route) => route.fulfill({ json: [] }))
  await page.route('**/library/ai-conversations/ask_ai/', async (route: Route) => {
    const body = route.request().postDataJSON() as AskBody
    asked.push(body)
    await route.fulfill({
      status: 201,
      json: {
        id: 1000 + asked.length,
        user: { id: 1, username: 'e2e_owner', first_name: 'Owner', last_name: '' },
        document: body.document_id,
        user_question: body.query,
        ai_response: ANSWER,
        page_reference: null,
        cited_text: body.quote ?? '',
        sources: [
          { index: 1, page: 3, text: PAGE3_EXCERPT },
          { index: 2, page: 5, text: 'words that are on no page of this document at all, so the page flashes instead' },
        ],
        ai_model: 'stub',
        token_count: 0,
        created_at: new Date().toISOString(),
      },
    })
  })
  return asked
}

const rail = (page: Page) => page.getByRole('navigation', { name: 'Side panels' })
const aiPanel = (page: Page) => page.getByRole('complementary', { name: 'Ask PaperPal' })

test.describe('the shell, as the owner', () => {
  test.use({ storageState: storageState('owner') })

  test('the top bar keeps sidebar controls, workspace switcher, Share and ⋯', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    const bar = page.locator('[data-topbar]')
    await expect(bar).not.toHaveAttribute('data-floating')
    await expect(bar.getByRole('button', { name: 'Document sidebar' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Search in document' })).toBeVisible()
    await expect(bar.getByRole('navigation', { name: 'Side panels' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Share', exact: true })).toBeVisible()
    for (const gone of ['Cite', 'Export PDF', 'Appearance', 'Commands', 'Chat']) {
      await expect(bar.getByRole('button', { name: gone, exact: true })).toHaveCount(0)
    }

    await bar.getByRole('button', { name: 'More' }).click()
    for (const item of ['Cite', 'Export PDF', 'Theme', 'Focus mode', 'Keyboard shortcuts', 'Commands']) {
      await expect(page.getByRole('menuitem', { name: new RegExp(`^${item}`) })).toBeVisible()
    }
    await page.getByRole('menuitem', { name: /^Theme/ }).hover()
    await page.getByRole('menuitemradio', { name: 'Sepia' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')

    await bar.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: /^Commands/ }).click()
    await expect(page.getByRole('dialog').getByRole('combobox')).toBeVisible()
    await page.keyboard.press('Escape')
    expect(errors).toEqual([])
  })

  test('the export dialog fits its width with a long title', async ({ page }) => {
    const id = seed().documents.reading
    await page.route(`**/library/documents/${id}/`, async (route: Route) => {
      const response = await route.fetch()
      const json = await response.json()
      await route.fulfill({ response, json: { ...json, extracted_title: 'A Very Long Paper Title '.repeat(8).trim() } })
    })
    await open(page)
    await page.locator('[data-topbar]').getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: /^Export PDF/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Export PDF' })
    await expect(dialog.getByRole('button', { name: 'Export', exact: true })).toBeInViewport({ ratio: 1 })
    const { client, scroll } = await dialog.evaluate((d) => ({ client: d.clientWidth, scroll: d.scrollWidth }))
    expect(scroll).toBe(client)
  })

  test('the top-bar panel switcher opens a panel, closes it on a second click, and goes away in focus mode', async ({ page }) => {
    const errors = collectErrors(page)
    await stubAI(page)
    await open(page)
    const ai = rail(page).getByRole('button', { name: 'Ask PaperPal' })
    const comments = rail(page).getByRole('button', { name: 'Comments' })

    await ai.click()
    await expect(aiPanel(page)).toBeVisible()
    await expect(aiPanel(page).getByRole('heading', { name: 'Ask PaperPal', exact: true })).toBeVisible()
    await expect(ai).toHaveAttribute('aria-pressed', 'true')
    await comments.click()
    await expect(page.getByRole('complementary', { name: 'Comments' })).toBeVisible()
    await expect(aiPanel(page)).toHaveCount(0)
    await comments.click()
    await expect(page.getByRole('complementary', { name: 'Comments' })).toHaveCount(0)

    // Alt+A still toggles the AI panel; the panel's close button closes it.
    await page.keyboard.press('Alt+A')
    await expect(aiPanel(page)).toBeVisible()
    await aiPanel(page).getByRole('button', { name: 'Close panel' }).click()
    await expect(aiPanel(page)).toHaveCount(0)

    await page.keyboard.press('f')
    await expect(rail(page)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(rail(page)).toBeVisible()
    expect(errors).toEqual([])
  })

  test('an answer renders Markdown with numbered citations that show their passage', async ({ page }) => {
    const errors = collectErrors(page)
    const asked = await stubAI(page)
    await open(page)
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()

    const suggestions = aiPanel(page).getByRole('list', { name: 'Suggested questions' })
    await expect(suggestions.getByRole('button')).toHaveCount(4)
    await suggestions.getByRole('button', { name: 'What are the key findings?' }).click()
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0]).toMatchObject({ document_id: seed().documents.reading, query: 'What are the key findings?' })
    expect(asked[0].quote).toBeUndefined()

    const answer = aiPanel(page).getByTestId('ai-answer')
    await expect(answer.locator('strong')).toHaveText('two findings')
    await expect(answer.locator('li')).toHaveCount(2)
    // [9] names no source: it is dropped, not shown.
    await expect(answer.locator('[data-citation]')).toHaveText(['1', '2'])
    await expect(answer).not.toContainText('[9]')
    await expect(answer).not.toContainText('9')

    // Hover shows the source; a click shows its passage on page 3, flashed.
    const first = answer.locator('[data-citation="1"]')
    await first.hover()
    const card = page.getByTestId('citation-card')
    await expect(card).toContainText('Page 3')
    await expect(card).toContainText('zebrafish retrieval')
    await first.click()
    await expect.poll(() => shownPage(page)).toBe(3)
    await expect(page.getByTestId('flash')).toHaveAttribute('data-kind', 'passage')

    // A passage that isn't in the text layer flashes its page instead.
    await answer.locator('[data-citation="2"]').click()
    await expect.poll(() => shownPage(page)).toBe(5)
    await expect(page.getByTestId('flash')).toHaveAttribute('data-kind', 'page')

    // Retry asks the same question again.
    await aiPanel(page).getByRole('button', { name: 'Retry' }).last().click()
    await expect.poll(() => asked.length).toBe(2)
    expect(asked[1].query).toBe('What are the key findings?')
    await expect(aiPanel(page).getByTestId('ai-answer')).toHaveCount(2)
    expect(errors).toEqual([])
  })

  test('"Ask" on selected text puts the passage in a quote chip that goes with the question', async ({ page }) => {
    const errors = collectErrors(page)
    const asked = await stubAI(page)
    await open(page)

    const select = async () => {
      const { at } = await firstPage(page)
      const a = at(74, 241)
      const b = at(298, 241)
      await page.mouse.move(a.x, a.y)
      await page.mouse.down()
      await page.mouse.move(b.x, b.y, { steps: 6 })
      await page.mouse.up()
      await page.getByRole('button', { name: 'Ask', exact: true }).click()
    }

    await select()
    const chip = aiPanel(page).getByTestId('quote-chip')
    await expect(chip).toContainText('10. attention transformer')
    await aiPanel(page).getByRole('button', { name: 'Remove the quoted passage' }).click()
    await expect(chip).toHaveCount(0)

    await select()
    await expect(chip).toBeVisible()
    const box = aiPanel(page).getByRole('textbox')
    await expect(box).toBeFocused()
    await box.press('Enter') // a quote may go without a question of its own
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0].query).toBe('Explain this passage.')
    expect(asked[0].quote).toMatch(/^10\. /)
    await expect(chip).toHaveCount(0)
    // The question bubble shows the passage it quoted.
    await expect(aiPanel(page).getByRole('article').first()).toContainText(asked[0].quote!.slice(0, 20))
    expect(errors).toEqual([])
  })
})

test.describe('the shell, as a viewer', () => {
  test.use({ storageState: storageState('viewer') })

  test('a viewer gets "Shared with you" instead of Share', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page, 'viewer')
    const bar = page.locator('[data-topbar]')
    await expect(bar.getByRole('button', { name: 'Shared with you' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

test.describe('the shell on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the top bar has search, workspace panels and ⋯, and the panels are a sheet with tabs', async ({ page }) => {
    const errors = collectErrors(page)
    await stubAI(page)
    await open(page)
    const bar = page.locator('[data-topbar]')
    await expect(rail(page)).toHaveCount(0)
    await expect(bar.getByRole('button', { name: 'Search in document' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Workspace panels' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0)

    await bar.getByRole('button', { name: 'More' }).tap()
    await expect(page.getByRole('menuitem', { name: 'Share' })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: 'Contents' })).toBeVisible()
    await page.keyboard.press('Escape')

    await bar.getByRole('button', { name: 'Workspace panels' }).tap()
    const sheet = page.getByRole('region', { name: 'Side panel' })
    await expect(sheet.getByRole('tab', { name: 'AI' })).toHaveAttribute('aria-selected', 'true')
    await sheet.getByRole('tab', { name: 'Comments' }).tap()
    await expect(sheet.getByRole('tab', { name: 'Comments' })).toHaveAttribute('aria-selected', 'true')
    expect(errors).toEqual([])
  })
})

test.describe('the shell on tablets and split-screen', () => {
  test.use({ storageState: storageState('owner') })

  test('landscape tablet (1024×768) docks one panel at a time and keeps canvas >= 420 px', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 1024, height: 768 })
    await stubAI(page)
    await open(page)

    const bar = page.locator('[data-topbar]')
    await expect(bar).not.toHaveAttribute('data-floating')

    // Open left sidebar -> docked.
    await bar.getByRole('button', { name: 'Document sidebar' }).click()
    const left = page.getByTestId('left-sidebar')
    await expect(left).toBeVisible()
    await expect(left).toHaveAttribute('data-layout', 'docked')

    // Opening right panel closes left sidebar (mutually exclusive docking).
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()
    const right = page.getByTestId('right-panel')
    await expect(right).toBeVisible()
    await expect(right).toHaveAttribute('data-layout', 'docked')
    await expect(left).toHaveCount(0)

    // Canvas stays >= 420 px wide and there is no horizontal overflow.
    const canvasBox = await page.getByTestId('pdf-canvas').boundingBox()
    expect(canvasBox?.width ?? 0).toBeGreaterThanOrEqual(420)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    expect(overflow).toBe(false)

    // Opening left sidebar again closes the right panel.
    await bar.getByRole('button', { name: 'Document sidebar' }).click()
    await expect(left).toBeVisible()
    await expect(right).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('portrait tablet (820×1180) opens overlay slide-over drawers without squeezing the PDF', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 820, height: 1180 })
    // Even if desktop preferences remembered open panels, portrait tablet starts with both closed.
    await page.addInitScript(() => {
      localStorage.setItem('pp-viewer-rail-open', '1')
      localStorage.setItem('pp-viewer-panel-open', '1')
    })
    await stubAI(page)
    await open(page)

    const bar = page.locator('[data-topbar]')
    await expect(bar).not.toHaveAttribute('data-floating')
    await expect(page.getByTestId('left-sidebar')).toHaveCount(0)
    await expect(page.getByTestId('right-panel')).toHaveCount(0)

    // Open right panel -> overlay drawer; PDF canvas keeps full viewport width.
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()
    const right = page.getByTestId('right-panel')
    await expect(right).toBeVisible()
    await expect(right).toHaveAttribute('data-layout', 'drawer')
    await expect(page.getByTestId('panel-backdrop')).toBeVisible()
    const canvasBox = await page.getByTestId('pdf-canvas').boundingBox()
    expect(canvasBox?.width ?? 0).toBeGreaterThanOrEqual(815)

    // Switching to left sidebar closes right drawer and opens left drawer.
    await bar.getByRole('button', { name: 'Document sidebar' }).click()
    const left = page.getByTestId('left-sidebar')
    await expect(left).toBeVisible()
    await expect(left).toHaveAttribute('data-layout', 'drawer')
    await expect(right).toHaveCount(0)

    // Clicking the backdrop dismisses the drawer.
    await page.getByTestId('panel-backdrop').click({ position: { x: 600, y: 400 } })
    await expect(left).toHaveCount(0)

    // Pressing Escape also dismisses an open drawer.
    await rail(page).getByRole('button', { name: 'Annotations' }).click()
    await expect(right).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(right).toHaveCount(0)

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
    expect(overflow).toBe(false)
    expect(errors).toEqual([])
  })
})
