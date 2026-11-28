/**
 * The Annotations log (specs/viewer.md Phase 4):
 * - empty state teaching the tools (and read-only for viewers);
 * - cards with colour bar, quote, area thumbnail, comment, tags, author, page and time;
 * - filters (type, colour/meaning, tag, author, page range), text search, sort and counts;
 * - two-way sync (click card → scroll & flash; select on page → card scrolls into view; `[`/`]`);
 * - inline comment and tag editing, plus multi-select (copy as Markdown, recolour, tag, delete);
 * - phone layout (bottom sheet tab, no overflow, tap card closes sheet and jumps).
 *
 * Uses the seeded `reading` document (6 pages, no seeded annotations) and cleans up every
 * annotation it creates in `afterAll` so the other specs see it untouched.
 */
import { expect, test, type Page } from '@playwright/test'
import { apiAs, collectErrors, expectRows, openDocument, rows, seed, shownPage, storageState, type Role } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

async function openReading(page: Page, role: Role = 'owner') {
  const docId = seed().documents.reading
  const { status } = await apiAs(role, 'PUT', `/library/documents/${docId}/reading-state/`, FRESH)
  expect(status).toBe(200)
  await openDocument(page, docId)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

async function clearReadingAnnotations() {
  const docId = seed().documents.reading
  const { data } = await apiAs<{ id: number }[]>('owner', 'GET', `/library/annotations/?document_id=${docId}`)
  for (const row of Array.isArray(data) ? data : []) {
    await apiAs('owner', 'DELETE', `/library/annotations/${row.id}/`)
  }
}

async function seedLogAnnotations() {
  await clearReadingAnnotations()
  const docId = seed().documents.reading
  const post = async (role: Role, body: Record<string, unknown>) => {
    const { status, data } = await apiAs<{ id: number; client_id: string }>(role, 'POST', '/library/annotations/', {
      document: docId,
      ink: [],
      text: '',
      comment: '',
      font_size: null,
      ...body,
    })
    expect(status).toBe(201)
    return data
  }

  // Distinct creation timestamps (small gaps) so "Newest first" order is deterministic.
  const h1 = await post('owner', {
    client_id: '10000000-0000-4000-8000-000000000001',
    kind: 'highlight',
    page_index: 0,
    rects: [[72, 110, 320, 124]],
    text: 'Gradient baseline corpus convergence',
    comment: 'Core setup',
    color: '#FFD54F',
    tags: ['Methods', 'key'],
  })
  await new Promise((r) => setTimeout(r, 30))

  const area = await post('owner', {
    client_id: '10000000-0000-4000-8000-000000000002',
    kind: 'area',
    page_index: 2,
    rects: [[72, 95, 340, 195]],
    comment: 'Table region',
    color: '#51CF66',
    tags: ['Methods'],
  })
  await new Promise((r) => setTimeout(r, 30))

  const note = await post('commenter', {
    client_id: '10000000-0000-4000-8000-000000000003',
    kind: 'note',
    page_index: 4,
    rects: [[100, 140, 124, 164]],
    comment: 'Check baseline numbers',
    color: '#FF6B6B',
    tags: ['critique'],
  })
  await new Promise((r) => setTimeout(r, 30))

  const text = await post('owner', {
    client_id: '10000000-0000-4000-8000-000000000004',
    kind: 'freetext',
    page_index: 5,
    rects: [[80, 120, 260, 144]],
    comment: 'Follow-up question',
    color: '#1C7ED6',
    font_size: 12,
  })

  return { h1, area, note, text }
}

const rail = (page: Page) => page.getByRole('navigation', { name: 'Side panels' })
const panel = (page: Page) => page.getByRole('complementary', { name: 'Annotations' })

test.afterAll(async () => {
  await clearReadingAnnotations()
  for (const role of ['owner', 'viewer'] as const) {
    await apiAs(role, 'PUT', `/library/documents/${seed().documents.reading}/reading-state/`, FRESH)
  }
})

test.describe('the annotations log empty state', () => {
  test.describe.configure({ mode: 'serial' })

  test.use({ storageState: storageState('owner') })

  test('teaches the tools for annotators and activates a picked tool', async ({ page }) => {
    const errors = collectErrors(page)
    await clearReadingAnnotations()
    await openReading(page)

    await rail(page).getByRole('button', { name: 'Annotations' }).click()
    await expect(panel(page)).toBeVisible()
    await expect(panel(page)).toContainText('No annotations yet')
    const guide = panel(page).getByRole('list', { name: 'Annotation tools' })
    await expect(guide.getByRole('button')).toHaveCount(5)

    await guide.getByRole('button', { name: /Area/ }).click()
    const tool = await page.evaluate(
      () => (window as unknown as { __ppTest: { interaction: { getActiveToolId(): string } } }).__ppTest.interaction.getActiveToolId(),
    )
    expect(tool).toBe('square')

    // Viewers get a read-only empty state without tool buttons.
    const viewer = await page.context().browser()!.newPage({ storageState: storageState('viewer') })
    await openReading(viewer, 'viewer')
    await rail(viewer).getByRole('button', { name: 'Annotations' }).click()
    await expect(panel(viewer)).toContainText('No annotations yet')
    await expect(panel(viewer).getByRole('list', { name: 'Annotation tools' })).toHaveCount(0)
    await viewer.close()
    expect(errors).toEqual([])
  })
})

test.describe('the annotations log with items', () => {
  test.describe.configure({ mode: 'serial' })
  test.use({ storageState: storageState('owner') })

  test('renders cards with area thumbnail, filters, search, sort and counts', async ({ page }) => {
    const errors = collectErrors(page)
    const { h1, area, note, text } = await seedLogAnnotations()
    await openReading(page)

    // Alt+L opens the Annotations panel.
    await page.keyboard.press('Alt+l')
    await expect(panel(page)).toBeVisible()
    await expect(panel(page).getByTestId('annotations-count')).toHaveText('4 annotations')

    const cards = panel(page).locator('article[data-annotation-id]')
    await expect(cards).toHaveCount(4)
    // Default sort: page order (1, 3, 5, 6).
    const pageOrder = await cards.evaluateAll((els) => els.map((el) => el.getAttribute('data-annotation-id')))
    expect(pageOrder).toEqual([h1.client_id, area.client_id, note.client_id, text.client_id])

    // Area card renders a real PDF crop thumbnail.
    const thumb = panel(page).getByTestId('area-thumbnail').locator('img[src^="blob:"]')
    await expect(thumb).toBeVisible()

    // Sort: Newest first reverses creation order.
    await panel(page).getByRole('button', { name: 'Sort annotations' }).click()
    await page.getByRole('menuitemradio', { name: 'Newest first' }).click()
    const newestOrder = await cards.evaluateAll((els) => els.map((el) => el.getAttribute('data-annotation-id')))
    expect(newestOrder).toEqual([text.client_id, note.client_id, area.client_id, h1.client_id])
    await panel(page).getByRole('button', { name: 'Sort annotations' }).click()
    await page.getByRole('menuitemradio', { name: 'Page order' }).click()

    // Filter by Type (Area).
    await panel(page).getByRole('button', { name: 'Filter annotations' }).click()
    const pop = page.getByRole('dialog', { name: 'Annotation filters' })
    await pop.getByRole('button', { name: /^Area/ }).click()
    await expect(panel(page).getByTestId('annotations-count')).toHaveText('1 of 4 annotations')
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText('Table region')

    // Reset & filter by Colour meaning (Disagree = red).
    await pop.getByRole('button', { name: 'Reset' }).click()
    await pop.getByRole('button', { name: /^Disagree/ }).click()
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText('Check baseline numbers')

    // Reset & filter by Tag (Methods).
    await pop.getByRole('button', { name: 'Reset' }).click()
    await pop.getByRole('button', { name: /^Methods/ }).click()
    await expect(cards).toHaveCount(2)

    // Reset & filter by Author (Commenter).
    await pop.getByRole('button', { name: 'Reset' }).click()
    await pop.getByRole('button', { name: /e2e_commenter|Commenter/ }).click()
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText('Check baseline numbers')

    // Reset & filter by Page range (2 to 5).
    await pop.getByRole('button', { name: 'Reset' }).click()
    await pop.getByRole('spinbutton', { name: 'From page' }).fill('2')
    await pop.getByRole('spinbutton', { name: 'To page' }).fill('5')
    await expect(cards).toHaveCount(2)
    await page.keyboard.press('Escape')

    // Clear via chip bar.
    await panel(page).getByRole('button', { name: 'Clear all' }).click()
    await expect(cards).toHaveCount(4)

    // Text search across quote/comment and empty-match recovery.
    const searchBox = panel(page).getByRole('searchbox', { name: 'Search annotations' })
    await searchBox.fill('gradient core')
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText('Core setup')
    await searchBox.fill('nothing-matches-xyz')
    await expect(panel(page)).toContainText('No matching annotations')
    await panel(page).getByRole('button', { name: 'Clear filters' }).click()
    await expect(cards).toHaveCount(4)

    expect(errors).toEqual([])
  })

  test('supports two-way sync and [ / ] keyboard stepping', async ({ page }) => {
    const errors = collectErrors(page)
    const { h1, area, note } = await seedLogAnnotations()
    await openReading(page)
    await rail(page).getByRole('button', { name: 'Annotations' }).click()

    // Click page 5 card → scrolls to page 5, flashes passage, marks card active.
    const noteCard = panel(page).locator(`article[data-annotation-id="${note.client_id}"]`)
    await noteCard.getByText('Check baseline numbers').click()
    await expect.poll(() => shownPage(page)).toBe(5)
    await expect(page.getByTestId('flash')).toHaveAttribute('data-kind', 'passage')
    await expect(noteCard).toHaveAttribute('aria-current', 'true')

    // Select page 1 highlight on the PDF → its card becomes active and scrolls into view.
    await page.evaluate((nm) => {
      type A = { nm: string; ref: unknown }
      type T = { annotation: { list(): A[]; selection: { select(refs: unknown[]): void } } }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const target = t.annotation.list().find((a) => a.nm === nm)
      if (!target) throw new Error('missing annotation')
      t.annotation.selection.select([target.ref])
    }, h1.client_id)
    const h1Card = panel(page).locator(`article[data-annotation-id="${h1.client_id}"]`)
    await expect(h1Card).toHaveAttribute('aria-current', 'true')
    await expect(h1Card).toBeInViewport()

    // Dismiss popover focus, then press ] → jumps to page 3 area; press [ → back to page 1 highlight.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(']')
    await expect.poll(() => shownPage(page)).toBe(3)
    await expect(panel(page).locator(`article[data-annotation-id="${area.client_id}"]`)).toHaveAttribute('aria-current', 'true')
    await page.keyboard.press('[')
    await expect.poll(() => shownPage(page)).toBe(1)
    await expect(h1Card).toHaveAttribute('aria-current', 'true')

    expect(errors).toEqual([])
  })

  test('edits comments and tags inline and runs multi-select copy, recolour, tag and delete', async ({ page }) => {
    const errors = collectErrors(page)
    const docId = seed().documents.reading
    const { h1, area, note } = await seedLogAnnotations()
    await openReading(page)
    await rail(page).getByRole('button', { name: 'Annotations' }).click()

    // Inline edit comment on owner's highlight.
    const h1Card = panel(page).locator(`article[data-annotation-id="${h1.client_id}"]`)
    await h1Card.hover()
    await h1Card.getByRole('button', { name: 'Edit comment' }).click()
    await h1Card.getByRole('textbox', { name: 'Comment' }).fill('Updated core setup')
    await h1Card.getByRole('button', { name: 'Save' }).click()
    await expect(h1Card).toContainText('Updated core setup')
    await expectRows(page, docId, (r) => r.some((x) => x.client_id === h1.client_id && (x as unknown as { comment: string }).comment === 'Updated core setup'))

    // Inline edit tags on owner's highlight.
    await h1Card.getByRole('button', { name: 'Edit tags' }).click()
    const tagBox = h1Card.getByRole('textbox', { name: 'Add a tag' })
    await tagBox.fill('priority')
    await tagBox.press('Enter')
    await h1Card.getByRole('button', { name: 'Done' }).click()
    await expect(h1Card).toContainText('priority')

    // Commenter's note isn't editable by owner (no Edit comment), but owner can delete it.
    const noteCard = panel(page).locator(`article[data-annotation-id="${note.client_id}"]`)
    await expect(noteCard.getByRole('button', { name: 'Edit comment' })).toHaveCount(0)
    await expect(noteCard.getByRole('button', { name: 'Delete annotation' })).toHaveCount(1)

    // Multi-select h1 + area.
    await panel(page).getByRole('button', { name: 'Select annotations' }).click()
    await h1Card.getByRole('checkbox').click()
    const areaCard = panel(page).locator(`article[data-annotation-id="${area.client_id}"]`)
    await areaCard.getByRole('checkbox').click()
    const bulkBar = panel(page).getByRole('toolbar', { name: 'Bulk annotation actions' })
    await expect(bulkBar).toContainText('2 selected')

    // Copy as Markdown (capture clipboard call in page).
    await page.evaluate(() => {
      ;(window as unknown as { __copied?: string }).__copied = ''
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (txt: string) => {
            ;(window as unknown as { __copied?: string }).__copied = txt
          },
        },
      })
    })
    await bulkBar.getByRole('button', { name: 'Copy as Markdown' }).click()
    const copied = await page.evaluate(() => (window as unknown as { __copied?: string }).__copied ?? '')
    expect(copied).toContain('> Gradient baseline corpus convergence')
    expect(copied).toContain('Updated core setup')
    expect(copied).toContain('Table region')
    expect(copied).toContain('p. 1')
    expect(copied).toContain('p. 3')

    // Bulk recolour to Purple (#B197FC).
    await bulkBar.getByRole('button', { name: 'Recolour selected' }).click()
    await page.getByRole('dialog', { name: 'Bulk colour' }).getByRole('button', { name: 'Set colour to Purple' }).click()
    await expectRows(page, docId, (r) =>
      [h1.client_id, area.client_id].every((id) => r.find((x) => x.client_id === id)?.color === '#B197FC'),
    )

    // Bulk tag with "batch-tag".
    await bulkBar.getByRole('button', { name: 'Tag selected' }).click()
    const bulkTag = page.getByRole('dialog', { name: 'Bulk tags' })
    await bulkTag.getByRole('textbox', { name: 'Tag name' }).fill('batch-tag')
    await bulkTag.getByRole('button', { name: 'Add' }).click()
    await page.keyboard.press('Escape')
    await expect.poll(async () => {
      const list = (await rows(page, docId)) as unknown as { client_id: string; tags: string[] }[]
      return [h1.client_id, area.client_id].every((id) => list.find((x) => x.client_id === id)?.tags.includes('batch-tag'))
    }).toBe(true)

    // Bulk delete h1 + area.
    await bulkBar.getByRole('button', { name: 'Delete selected' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click()
    await expectRows(page, docId, (r) => !r.some((x) => x.client_id === h1.client_id || x.client_id === area.client_id))
    await expect(panel(page).getByTestId('annotations-count')).toHaveText('2 annotations')

    expect(errors).toEqual([])
  })
})

test.describe('the annotations log on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('opens in the sheet, fits without sideways scroll, and tapping a card closes the sheet and jumps', async ({ page }) => {
    const errors = collectErrors(page)
    await seedLogAnnotations()
    await openReading(page)

    await page.locator('[data-topbar]').getByRole('button', { name: 'Workspace panels' }).tap()
    const sheet = page.getByRole('region', { name: 'Side panel' })
    await sheet.getByRole('tab', { name: 'Annotations' }).tap()
    await expect(sheet.getByTestId('annotations-count')).toHaveText('4 annotations')

    // Fits phone width without horizontal overflow.
    const fits = await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    expect(fits).toBe(true)

    // Tapping page 5 note closes the sheet and jumps to page 5.
    await sheet.getByText('Check baseline numbers').tap()
    await expect(sheet).toHaveCount(0)
    await expect.poll(() => shownPage(page)).toBe(5)
    expect(errors).toEqual([])
  })
})
