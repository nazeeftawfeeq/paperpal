/**
 * The private per-document Notebook (specs/viewer.md Phase 5):
 * - Tiptap rich text (headings, bold, lists, quotes, code, links) with autosave indicator
 *   and reload persistence;
 * - privacy per user across owner, commenter and viewer roles;
 * - "Add to notebook" from annotation cards (single & multi-select) and drag-and-drop into
 *   the Notes rail icon / editor, creating quote blocks that jump back to their page and position;
 * - Export the notebook as Markdown (download `.md` and copy to clipboard);
 * - phone layout (bottom sheet tab, no horizontal overflow, tap quote jumps & closes sheet).
 *
 * Uses the seeded `reading` document (6 pages) and cleans up its annotations and notes in `afterAll`.
 */
import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { apiAs, collectErrors, openDocument, seed, shownPage, storageState, type Role } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }
const EMPTY_DOC = { type: 'doc', content: [{ type: 'paragraph' }] }

async function openReading(page: Page, role: Role = 'owner') {
  const docId = seed().documents.reading
  const { status } = await apiAs(role, 'PUT', `/library/documents/${docId}/reading-state/`, FRESH)
  expect(status).toBe(200)
  await openDocument(page, docId)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

async function clearReadingState() {
  const docId = seed().documents.reading
  const { data } = await apiAs<{ id: number }[]>('owner', 'GET', `/library/annotations/?document_id=${docId}`)
  for (const row of Array.isArray(data) ? data : []) {
    await apiAs('owner', 'DELETE', `/library/annotations/${row.id}/`)
  }
  for (const role of ['owner', 'commenter', 'viewer'] as const) {
    await apiAs(role, 'PUT', `/library/documents/${docId}/note/`, { content: EMPTY_DOC })
    await apiAs(role, 'PUT', `/library/documents/${docId}/reading-state/`, FRESH)
  }
}

async function seedAnnotations() {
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

  const hPage3 = await post('owner', {
    client_id: '20000000-0000-4000-8000-000000000001',
    kind: 'highlight',
    page_index: 2,
    rects: [[72, 160, 320, 174]],
    text: 'zebrafish retrieval attention transformer',
    comment: 'Important finding on page 3',
    color: '#FFD54F',
    tags: ['results'],
  })

  const notePage5 = await post('commenter', {
    client_id: '20000000-0000-4000-8000-000000000002',
    kind: 'note',
    page_index: 4,
    rects: [[96, 180, 120, 204]],
    comment: 'Check ablation table on page 5',
    color: '#51CF66',
  })

  return { hPage3, notePage5 }
}

const rail = (page: Page) => page.getByRole('navigation', { name: 'Side panels' })
const notesPanel = (page: Page) => page.getByRole('complementary', { name: 'Notes' })
const annPanel = (page: Page) => page.getByRole('complementary', { name: 'Annotations' })

test.afterAll(async () => {
  await clearReadingState()
})

test.describe('the private notebook', () => {
  test.describe.configure({ mode: 'serial' })
  test.use({ storageState: storageState('owner') })

  test('edits rich text, autosaves, persists across reload, and stays private per user', async ({ page }) => {
    const errors = collectErrors(page)
    await clearReadingState()
    await openReading(page)

    // Alt+N opens the Notes panel.
    await page.keyboard.press('Alt+n')
    await expect(notesPanel(page)).toBeVisible()

    const editor = notesPanel(page).getByRole('textbox', { name: 'Document notebook' })
    await editor.click()

    // Heading 2 via toolbar.
    await notesPanel(page).getByRole('button', { name: 'Heading 2' }).click()
    await page.keyboard.type('Reading Summary')
    await page.keyboard.press('Enter')

    // Bold + plain text + link via toolbar popover.
    await notesPanel(page).getByRole('button', { name: 'Bold' }).click()
    await page.keyboard.type('Key point')
    await notesPanel(page).getByRole('button', { name: 'Bold' }).click()
    await page.keyboard.type(' — see ')
    await notesPanel(page).getByRole('button', { name: 'Insert link' }).click()
    const linkDialog = page.getByRole('dialog', { name: 'Link URL' })
    await linkDialog.getByRole('textbox', { name: 'Link URL' }).fill('https://example.org/ref')
    await linkDialog.getByRole('button', { name: 'Apply' }).click()
    await page.keyboard.press('Enter')

    // Bullet list.
    await notesPanel(page).getByRole('button', { name: 'Bullet list' }).click()
    await page.keyboard.type('First observation')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Second observation')

    // Autosave settles to "Saved".
    const status = notesPanel(page).getByTestId('note-save-status')
    await expect(status).toContainText('Saved', { timeout: 6000 })

    // Reload and verify rich structure persisted.
    await page.reload()
    await page.waitForFunction(() => (window as unknown as { __ppTest?: { loaded: () => boolean } }).__ppTest?.loaded() === true)
    await expect(notesPanel(page)).toBeVisible()
    await expect(editor.locator('h2')).toHaveText('Reading Summary')
    await expect(editor.locator('strong')).toHaveText('Key point')
    await expect(editor.locator('a[href="https://example.org/ref"]')).toBeVisible()
    await expect(editor.locator('ul li')).toHaveCount(2)

    // Viewer has their own private notebook and never sees the owner's text.
    const viewer = await page.context().browser()!.newPage({ storageState: storageState('viewer') })
    await openReading(viewer, 'viewer')
    await rail(viewer).getByRole('button', { name: 'Notes' }).click()
    const viewerEditor = notesPanel(viewer).getByRole('textbox', { name: 'Document notebook' })
    await expect(viewerEditor).toBeVisible()
    await expect(viewerEditor).not.toContainText('Reading Summary')
    await viewerEditor.click()
    await viewer.keyboard.type('Viewer private thought')
    await expect(notesPanel(viewer).getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })
    await viewer.close()

    // Owner still only sees their own notebook.
    const ownerNote = await apiAs<{ content_text: string }>('owner', 'GET', `/library/documents/${seed().documents.reading}/note/`)
    expect(ownerNote.data.content_text).toContain('Reading Summary')
    expect(ownerNote.data.content_text).not.toContain('Viewer private thought')

    expect(errors).toEqual([])
  })

  test('adds annotations to notebook (click and drag-and-drop), jumps to page, and exports Markdown', async ({ page }) => {
    const errors = collectErrors(page)
    await clearReadingState()
    const { hPage3, notePage5 } = await seedAnnotations()
    await openReading(page)

    // Open Annotations log and click "Add to notebook" on page-3 highlight.
    await rail(page).getByRole('button', { name: 'Annotations' }).click()
    const card3 = annPanel(page).locator(`article[data-annotation-id="${hPage3.client_id}"]`)
    await expect(card3).toBeVisible()
    await card3.getByRole('button', { name: 'Add to notebook' }).click()

    // Switches to Notes and inserts the quote card.
    await expect(notesPanel(page)).toBeVisible()
    const quote3 = notesPanel(page).locator(`[data-annotation-quote="${hPage3.client_id}"]`)
    await expect(quote3).toBeVisible()
    await expect(quote3).toContainText('zebrafish retrieval attention transformer')
    await expect(quote3).toContainText('p. 3')
    await expect(notesPanel(page).getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })

    // Drag the page-5 note card from Annotations onto the Notes rail icon.
    await rail(page).getByRole('button', { name: 'Annotations' }).click()
    const card5 = annPanel(page).locator(`article[data-annotation-id="${notePage5.client_id}"]`)
    await expect(card5).toBeVisible()
    await card5.dragTo(rail(page).getByRole('button', { name: 'Notes' }))

    await expect(notesPanel(page)).toBeVisible()
    const quote5 = notesPanel(page).locator(`[data-annotation-quote="${notePage5.client_id}"]`)
    await expect(quote5).toBeVisible()
    await expect(quote5).toContainText('Check ablation table on page 5')
    await expect(quote5).toContainText('p. 5')
    await expect(notesPanel(page).getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })

    // Click quote cards to jump to their pages and flash their positions.
    await quote5.getByRole('button', { name: 'Jump to page 5' }).click()
    await expect.poll(() => shownPage(page)).toBe(5)
    await expect(page.getByTestId('flash')).toBeVisible()

    await quote3.getByRole('button', { name: 'Jump to page 3' }).click()
    await expect.poll(() => shownPage(page)).toBe(3)

    // Download notebook as Markdown and check its contents.
    const downloadPromise = page.waitForEvent('download')
    await notesPanel(page).getByRole('button', { name: 'Export notebook as Markdown' }).click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/-notes\.md$/)
    const path = await download.path()
    expect(path).toBeTruthy()
    const md = readFileSync(path!, 'utf8')
    expect(md).toContain('> zebrafish retrieval attention transformer')
    expect(md).toContain('— p. 3')
    expect(md).toContain('Important finding on page 3')
    expect(md).toContain('Check ablation table on page 5')
    expect(md).toContain('— Comment pin, p. 5')

    // Copy as Markdown via ⋯ menu.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            ;(window as unknown as { __copiedNote?: string }).__copiedNote = text
          },
        },
      })
    })
    await notesPanel(page).getByRole('button', { name: 'Notebook options' }).click()
    await page.getByRole('menuitem', { name: 'Copy as Markdown' }).click()
    const copied = await page.evaluate(() => (window as unknown as { __copiedNote?: string }).__copiedNote ?? '')
    expect(copied).toContain('zebrafish retrieval attention transformer')

    // Even after deleting the original annotation on page 5, the saved quote still jumps to page 5.
    await apiAs('owner', 'DELETE', `/library/annotations/${notePage5.id}/`)
    await quote5.getByRole('button', { name: 'Jump to page 5' }).click()
    await expect.poll(() => shownPage(page)).toBe(5)
    await expect(page.getByTestId('flash')).toBeVisible()

    // Removing a quote from the notebook deletes its card and autosaves.
    await quote5.getByRole('button', { name: 'Remove quote' }).click()
    await expect(quote5).toHaveCount(0)
    await expect(notesPanel(page).getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })

    expect(errors).toEqual([])
  })

  test('supports multi-select "Add selected to notebook" and direct drop onto the editor', async ({ page }) => {
    const errors = collectErrors(page)
    await clearReadingState()
    const { hPage3, notePage5 } = await seedAnnotations()
    await openReading(page)

    // Multi-select both annotations in the Annotations log and send them to the notebook at once.
    await rail(page).getByRole('button', { name: 'Annotations' }).click()
    await annPanel(page).getByRole('button', { name: 'Select annotations' }).click()
    await annPanel(page).getByRole('button', { name: /0 selected/ }).click()
    await annPanel(page).getByRole('button', { name: 'Add selected to notebook' }).click()

    await expect(notesPanel(page)).toBeVisible()
    await expect(notesPanel(page).locator(`[data-annotation-quote="${hPage3.client_id}"]`)).toBeVisible()
    await expect(notesPanel(page).locator(`[data-annotation-quote="${notePage5.client_id}"]`)).toBeVisible()
    await expect(notesPanel(page).getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })

    // Direct drop of an annotation payload onto the open Tiptap editor inserts a quote block.
    await clearReadingState()
    await page.reload()
    await page.waitForFunction(() => (window as unknown as { __ppTest?: { loaded: () => boolean } }).__ppTest?.loaded() === true)
    await expect(notesPanel(page)).toBeVisible()
    const editor = notesPanel(page).getByRole('textbox', { name: 'Document notebook' })
    await expect(editor).toBeVisible()

    const payload = JSON.stringify({
      annotationId: '20000000-0000-4000-8000-000000000099',
      pageIndex: 3,
      rect: { x: 72, y: 120, width: 220, height: 16 },
      kind: 'highlight',
      color: '#4DABF7',
      quote: 'Directly dropped passage from page 4',
      comment: 'Dropped right into ProseMirror',
      author: 'Owner',
    })
    await editor.evaluate((el, data) => {
      const dt = new DataTransfer()
      dt.setData('application/x-paperpal-annotation', data)
      el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
      el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    }, payload)

    const dropped = notesPanel(page).locator('[data-annotation-quote="20000000-0000-4000-8000-000000000099"]')
    await expect(dropped).toBeVisible()
    await expect(dropped).toContainText('Directly dropped passage from page 4')
    await expect(dropped).toContainText('p. 4')
    await expect(notesPanel(page).getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })
    await dropped.getByRole('button', { name: 'Jump to page 4' }).click()
    await expect.poll(() => shownPage(page)).toBe(4)

    expect(errors).toEqual([])
  })
})

test.describe('the notebook on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('fits in the bottom sheet without overflow, autosaves, and tapping a quote jumps and closes', async ({ page }) => {
    const errors = collectErrors(page)
    await clearReadingState()
    const { hPage3 } = await seedAnnotations()
    await openReading(page)

    await page.locator('[data-topbar]').getByRole('button', { name: 'Workspace panels' }).tap()
    const sheet = page.getByRole('region', { name: 'Side panel' })
    await sheet.getByRole('tab', { name: 'Annotations' }).tap()
    const card = sheet.locator(`article[data-annotation-id="${hPage3.client_id}"]`)
    await expect(card).toBeVisible()
    await card.getByRole('button', { name: 'Add to notebook' }).tap()

    // Sheet switches to Notes, fits 390 px cleanly.
    const quote = sheet.locator(`[data-annotation-quote="${hPage3.client_id}"]`)
    await expect(quote).toBeVisible()
    await expect(sheet.getByTestId('note-save-status')).toContainText('Saved', { timeout: 6000 })
    const fits = await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    expect(fits).toBe(true)

    // Tapping the quote closes the sheet and jumps to page 3.
    await quote.getByRole('button', { name: 'Jump to page 3' }).tap()
    await expect(sheet).toHaveCount(0)
    await expect.poll(() => shownPage(page)).toBe(3)
    expect(errors).toEqual([])
  })
})
