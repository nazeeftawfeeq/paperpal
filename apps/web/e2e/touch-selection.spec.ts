/**
 * Touch text selection QoL across phones & touch tablets (specs/touch-selection.md Phase 4):
 * - Phone touch (390x844): <SelectionHandles />, docked TouchSelectionBar, 0 px <Stage> reflow,
 *   no overflow down to 360 px, >= 44 px tap targets, highlight persistence, Ask/Explain AI,
 *   Select this page, and Clear selection;
 * - Phone Focus mode: TouchSelectionBar still appears over hidden chrome;
 * - NativeTextSheet: More -> View as text, selectable DOM text (`user-select: text`),
 *   Selection <-> Page 1 switcher without mutating PDF selection, native Select all, and Copy;
 * - Read-only viewer role on touch: omits top markup strip, keeps Copy/Ask/Note/More/Close;
 * - Touch tablet (820x1180): floating-pill TouchSelectionBar swapping BottomBar, handles mounted,
 *   and live modality handoff between mouse and touch pointers.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, collectErrors, engineState, expectRows, openDocument, rows, seed, storageState, type Role } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

async function openReadingDoc(page: Page, role: Role = 'owner') {
  const { status } = await apiAs(role, 'PUT', `/library/documents/${seed().documents.reading}/reading-state/`, FRESH)
  expect(status).toBe(200)
  await openDocument(page, seed().documents.reading)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
  await expect(page.locator('img[src^="blob:"]').first()).toBeVisible()
}

/** Select a character range on page 1 via the engine and wait until text resolves cleanly. */
async function selectRangeOnPage1(page: Page, start = 0, count = 48): Promise<string> {
  await expect
    .poll(async () => {
      return page.evaluate(
        async ({ start, count }) => {
          type T = {
            pages: { ref: unknown }[]
            selection: {
              select(input: { page: unknown; start: number; count: number }): void
              hasSelection(): boolean
              readText(): Promise<string>
            }
          }
          const t = (window as unknown as { __ppTest: T }).__ppTest
          if (!t?.pages?.[0]) return ''
          t.selection.select({ page: t.pages[0].ref, start, count })
          if (!t.selection.hasSelection()) return ''
          return (await t.selection.readText()).trim()
        },
        { start, count },
      )
    })
    .not.toBe('')

  return page.evaluate(async () => {
    type T = { selection: { readText(): Promise<string> } }
    return (await (window as unknown as { __ppTest: T }).__ppTest.selection.readText()).trim()
  })
}

/** Count rendered EmbedPDF <SelectionHandles /> elements inside the stage overlay. */
function selectionHandleCount(page: Page): Promise<number> {
  return page.getByTestId('pdf-canvas').evaluate((root) => {
    let count = 0
    for (const el of root.querySelectorAll<HTMLElement>('div')) {
      if (el.style.cursor === 'grab' && el.style.touchAction === 'none' && el.style.pointerEvents === 'auto') {
        count += 1
      }
    }
    return count
  })
}

interface AskBody {
  document_id: number
  query: string
  quote?: string
  quote_page?: number
  stream?: boolean
}

async function stubSSE(page: Page, tokens = ['Touch explanation [1].']): Promise<AskBody[]> {
  const asked: AskBody[] = []
  await page.route('**/library/ai-conversations/?document=*', (route: Route) => route.fulfill({ json: [] }))
  await page.route('**/library/ai-conversations/ask_ai/', async (route: Route) => {
    const body = route.request().postDataJSON() as AskBody
    asked.push(body)
    const done = {
      id: 2000 + asked.length,
      user: { id: 1, username: 'e2e_owner', first_name: 'Owner', last_name: '' },
      document: body.document_id,
      user_question: body.query,
      ai_response: tokens.join(''),
      page_reference: null,
      cited_text: body.quote ?? '',
      sources: [{ index: 1, page: 1, text: body.quote ?? 'sample excerpt' }],
      ai_model: 'stub',
      token_count: 0,
      created_at: new Date().toISOString(),
    }
    const sse =
      tokens.map((t) => `event: token\ndata: ${JSON.stringify({ text: t })}\n\n`).join('') +
      `event: done\ndata: ${JSON.stringify(done)}\n\n`
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse })
  })
  return asked
}

test.describe('Touch text selection — phone (390x844)', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('mounts handles and docked bar with 0 px Stage reflow, >= 44 px targets, highlight, AI, Select page, and Clear', async ({ page }) => {
    const errors = collectErrors(page)
    const docId = seed().documents.reading
    const asked = await stubSSE(page)
    await openReadingDoc(page)

    const canvas = page.getByTestId('pdf-canvas')
    const beforeBox = await canvas.boundingBox()
    expect(beforeBox).not.toBeNull()

    const initialText = await selectRangeOnPage1(page, 0, 48)
    expect(initialText.length).toBeGreaterThan(10)

    // Handles mounted; docked phone bar mounted (NOT desktop floating SelectionMenu); strictly 1 selection toolbar.
    await expect.poll(() => selectionHandleCount(page)).toBe(2)
    const bar = page.getByTestId('touch-selection-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toHaveAttribute('data-variant', 'phone')
    await expect(page.getByRole('toolbar', { name: 'Selected text' })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'More AI actions' })).toHaveCount(0)

    // 0 px <Stage> height change when TouchSelectionBar opens.
    const duringBox = await canvas.boundingBox()
    expect(Math.abs(duringBox!.height - beforeBox!.height)).toBeLessThan(0.5)

    // Zero horizontal overflow at 390 px and 360 px.
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 360, height: 844 })
    await expect.poll(() => bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 390, height: 844 })

    // Primary action buttons all meet >= 44 px touch target height.
    for (const label of ['Copy', 'Ask AI', 'Add to notebook', 'More selection actions', 'Clear selection']) {
      const box = await bar.getByRole('button', { name: label, exact: true }).boundingBox()
      expect(box && box.height >= 44, `${label} height >= 44 px`).toBe(true)
    }

    // 1-tap Highlight in chosen colour persists via API and clears selection cleanly.
    const beforeIds = new Set((await rows(page, docId)).map((r) => r.client_id))
    await bar.getByRole('button', { name: 'Highlight blue', exact: true }).tap()
    await expectRows(page, docId, (list) => list.some((r) => !beforeIds.has(r.client_id) && r.kind === 'highlight' && r.color === '#4DABF7'))
    await expect(bar).toBeHidden()
    const afterBox = await canvas.boundingBox()
    expect(Math.abs(afterBox!.height - beforeBox!.height)).toBeLessThan(0.5)

    // Ask AI -> Explain sends the selected passage and opens the AI sheet.
    await selectRangeOnPage1(page, 0, 48)
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Ask AI', exact: true }).tap()
    await page.getByRole('menuitem', { name: 'Explain', exact: true }).tap()
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0].query).toBe('Explain this passage.')
    expect(asked[0].quote).toBeTruthy()
    expect(asked[0].quote_page).toBe(1)
    const sidePanel = page.getByRole('region', { name: 'Side panel' })
    await expect(sidePanel).toBeVisible()
    await sidePanel.getByRole('button', { name: 'Close panel', exact: true }).tap()
    await expect(sidePanel).toBeHidden()

    // More -> Select this page expands selection to the full page, and Clear selection dismisses cleanly.
    const shortText = await selectRangeOnPage1(page, 0, 24)
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'More selection actions', exact: true }).tap()
    await page.getByRole('menuitem', { name: 'Select this page', exact: true }).tap()
    await expect
      .poll(async () =>
        page.evaluate(async () => {
          type T = { selection: { readText(): Promise<string> } }
          return (await (window as unknown as { __ppTest: T }).__ppTest.selection.readText()).trim().length
        }),
      )
      .toBeGreaterThan(shortText.length + 50)

    await bar.getByRole('button', { name: 'Clear selection', exact: true }).tap()
    await expect(bar).toBeHidden()
    expect((await engineState(page)).textSelected).toBe(false)
    expect(errors).toEqual([])
  })

  test('Focus mode on phone still surfaces TouchSelectionBar when selecting text', async ({ page }) => {
    const errors = collectErrors(page)
    await openReadingDoc(page)

    // Enter Focus mode via the top bar overflow menu.
    await page.locator('[data-topbar]').getByRole('button', { name: 'More', exact: true }).tap()
    await page.getByRole('menuitem', { name: /^Focus mode/ }).tap()

    await selectRangeOnPage1(page, 0, 36)
    const bar = page.getByTestId('touch-selection-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toHaveAttribute('data-variant', 'phone')

    await bar.getByRole('button', { name: 'Clear selection', exact: true }).tap()
    await expect(bar).toBeHidden()
    expect(errors).toEqual([])
  })

  test('NativeTextSheet opens via More -> View as text, toggles Selection/Page 1, runs Select all and Copy', async ({ page, context }) => {
    const errors = collectErrors(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openReadingDoc(page)

    const shortText = await selectRangeOnPage1(page, 0, 42)
    const bar = page.getByTestId('touch-selection-bar')
    await expect(bar).toBeVisible()

    await bar.getByRole('button', { name: 'More selection actions', exact: true }).tap()
    await page.getByRole('menuitem', { name: /View as text/ }).tap()

    const sheet = page.getByTestId('native-text-sheet')
    await expect(sheet).toBeVisible()
    await expect(sheet.getByText('Text view')).toBeVisible()

    const content = sheet.getByTestId('native-text-content')
    await expect(content).toContainText(shortText)
    const userSelect = await content.evaluate((el) => getComputedStyle(el).userSelect)
    expect(userSelect).toBe('text')

    // Toggle to Page 1: loads full page text without mutating the underlying PDF selection.
    await sheet.getByRole('radio', { name: 'Page 1', exact: true }).tap()
    await expect
      .poll(async () => (await content.innerText()).trim().length)
      .toBeGreaterThan(shortText.length + 50)
    const pdfSelectionAfterToggle = await page.evaluate(async () => {
      type T = { selection: { readText(): Promise<string> } }
      return (await (window as unknown as { __ppTest: T }).__ppTest.selection.readText()).trim()
    })
    expect(pdfSelectionAfterToggle).toBe(shortText)

    // Select all populates window.getSelection() with the box's text.
    await sheet.getByRole('button', { name: 'Select all', exact: true }).tap()
    const domSelected = await page.evaluate(() => window.getSelection()?.toString().trim() ?? '')
    const fullPageDisplayed = (await content.innerText()).trim()
    expect(domSelected.length).toBeGreaterThan(shortText.length + 50)
    expect(domSelected).toBe(fullPageDisplayed)

    // Copy writes the full text to the clipboard and shows toast.
    await sheet.getByRole('button', { name: 'Copy', exact: true }).tap()
    await expect(page.getByText('Copied')).toBeVisible()
    const clipboard = await page.evaluate(() => navigator.clipboard.readText())
    expect(clipboard.replace(/\r\n/g, '\n').trim()).toBe(fullPageDisplayed.replace(/\r\n/g, '\n'))

    // Close smoothly returns to the PDF.
    await sheet.getByRole('button', { name: 'Close text view', exact: true }).tap()
    await expect(sheet).toBeHidden()
    expect(errors).toEqual([])
  })
})

test.describe('Touch text selection — read-only viewer on phone', () => {
  test.use({ storageState: storageState('viewer'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('omits the markup strip and keeps Copy, Ask, Note, More, and Close functional', async ({ page }) => {
    const errors = collectErrors(page)
    await openReadingDoc(page, 'viewer')

    await selectRangeOnPage1(page, 0, 36)
    const bar = page.getByTestId('touch-selection-bar')
    await expect(bar).toBeVisible()

    // Markup controls hidden for read-only viewers.
    await expect(bar.getByRole('group', { name: 'Highlight in a colour' })).toHaveCount(0)
    await expect(bar.getByRole('button', { name: 'Underline' })).toHaveCount(0)

    // Primary viewer actions available.
    for (const label of ['Copy', 'Ask AI', 'Add to notebook', 'More selection actions', 'Clear selection']) {
      await expect(bar.getByRole('button', { name: label, exact: true })).toBeVisible()
    }

    await bar.getByRole('button', { name: 'Clear selection', exact: true }).tap()
    await expect(bar).toBeHidden()
    expect(errors).toEqual([])
  })
})

test.describe('Touch text selection — touch tablet (820x1180)', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true })

  test('mounts handles and floating tablet TouchSelectionBar, swaps BottomBar, and hands off seamlessly to mouse', async ({ page }) => {
    const errors = collectErrors(page)
    await openReadingDoc(page)

    await expect(page.getByRole('toolbar', { name: 'Document controls' })).toBeVisible()

    await selectRangeOnPage1(page, 0, 44)
    await expect.poll(() => selectionHandleCount(page)).toBe(2)

    const bar = page.getByTestId('touch-selection-bar')
    await expect(bar).toBeVisible()
    await expect(bar).toHaveAttribute('data-variant', 'tablet')
    await expect(page.getByRole('toolbar', { name: 'Selected text' })).toHaveCount(1)
    await expect(page.getByRole('toolbar', { name: 'Document controls' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'More AI actions' })).toHaveCount(0)

    // Switching to mouse pointer switches back to desktop floating <SelectionMenu> + BottomBar.
    await page.locator('[data-viewer-root]').evaluate((el) => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }))
    })
    await expect(bar).toHaveCount(0)
    await expect.poll(() => selectionHandleCount(page)).toBe(0)
    await expect(page.getByRole('toolbar', { name: 'Document controls' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'More AI actions' })).toBeVisible()

    // Touching again hands right back to touch handles + tablet TouchSelectionBar.
    await page.locator('[data-viewer-root]').evaluate((el) => {
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))
    })
    await expect(bar).toBeVisible()
    await expect(bar).toHaveAttribute('data-variant', 'tablet')
    await expect.poll(() => selectionHandleCount(page)).toBe(2)
    await expect(page.getByRole('button', { name: 'More AI actions' })).toHaveCount(0)

    expect(errors).toEqual([])
  })
})
