/**
 * Phase 2 UI revamp — Tri-pane Library workspace end-to-end smoke suite (specs/ui-revamp.md Phase 2):
 * - Library views (All Papers, My Library, Shared with me, Web Clips)
 * - Folder creation, navigation, breadcrumbs, sidebar tree, rename, move, and delete (zero native dialogs)
 * - Upload queue + tray (stubbed so zero AI cost; see the Uploads block at the end)
 * - Share & Cite dialogs opened from Library row actions & Inspector
 * - Unified Search bar: live Filter + inline Semantic search results (stubbed pgvector, $0 AI cost)
 * - Bulk selection + floating Bulk Action Bar + Escape to clear
 * - Command palette (Ctrl+K) + Dark mode toggle + AI-paused & Demo banners
 * - Phone (390x844) layout: overlay sidebar sheet, bottom inspector sheet, zero horizontal overflow
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, collectErrors, seed, storageState } from './env'

function usagePayload({ aiEnabled = true, aiMessage = null as string | null } = {}) {
  const q = (used: number, limit: number) => ({
    used,
    limit,
    remaining: Math.max(0, limit - used),
    period: 'day',
  })
  return {
    date: '2026-11-28',
    resets_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
    exempt: false,
    shared_pool: false,
    ai: { enabled: aiEnabled, reason: aiEnabled ? null : 'budget', message: aiMessage },
    uploads: { enabled: true, reason: null, message: null },
    quotas: {
      ai_questions: q(5, 30),
      voice: q(0, 15),
      clips: q(0, 10),
      documents: { used: 3, limit: 15, remaining: 12, period: 'total' },
      storage: { used: 1024, limit: 100 * 1024 * 1024, remaining: 100 * 1024 * 1024 - 1024, period: 'total', unit: 'bytes' },
      ocr_pages: { used: 0, limit: 100, remaining: 100, period: 'total' },
    },
    limits: { max_upload_mb: 20, max_bulk_files: 20, max_pages_per_doc: 60, max_query_chars: 1000, max_voice_seconds: 30, max_voice_mb: 1 },
  }
}

async function trackNativeDialogs(page: Page) {
  const fired: string[] = []
  page.on('dialog', async (d) => {
    fired.push(`${d.type()}: ${d.message()}`)
    await d.dismiss()
  })
  return fired
}

test.describe('Phase 2 — Tri-pane Library workspace (owner)', () => {
  test.use({ storageState: storageState('owner') })

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
    }).catch(() => undefined)
  })

  test('switches views, creates/navigates/renames/moves/deletes folders with zero native dialogs', async ({ page }) => {
    const errors = collectErrors(page)
    const nativeDialogs = await trackNativeDialogs(page)
    const stamp = Date.now()
    const parentName = `P2 Parent ${stamp}`
    const childName = `P2 Child ${stamp}`
    const renamedChild = `P2 Child Renamed ${stamp}`

    const cleanupIds: number[] = []
    try {
      await page.goto('/library')

      // Sidebar views switch cleanly
      const sidebar = page.getByRole('complementary', { name: 'Library sidebar' })
      await expect(sidebar).toBeVisible()
      await sidebar.getByRole('button', { name: 'My Library' }).click()
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('My Library')

      await sidebar.getByRole('button', { name: 'Shared with me' }).click()
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Shared with me')

      await sidebar.getByRole('button', { name: 'Web Clips' }).click()
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Web Clips')

      // Back to My Library to create two folders
      await sidebar.getByRole('button', { name: 'My Library' }).click()

      for (const name of [parentName, childName]) {
        await sidebar.getByRole('button', { name: /add new/i }).click()
        await page.getByRole('menuitem', { name: /new folder/i }).click()
        const dlg = page.getByRole('dialog', { name: 'New folder' })
        await dlg.getByPlaceholder('Folder name').fill(name)
        await dlg.getByRole('button', { name: 'Create' }).click()
        await expect(dlg).toBeHidden()
        await expect(page.getByText(`Created folder "${name}"`)).toBeVisible()
      }

      // Record IDs for guaranteed cleanup
      const rootFolders = await apiAs<Array<{ id: number; name: string }>>('owner', 'GET', '/library/folders/?parent=null')
      for (const f of rootFolders.data) {
        if (f.name === parentName || f.name === childName) cleanupIds.push(f.id)
      }

      // Rename child folder via row menu
      await page.getByRole('button', { name: `More actions for ${childName}` }).click()
      await page.getByRole('menuitem', { name: 'Rename' }).click()
      const renameDlg = page.getByRole('dialog', { name: 'Rename folder' })
      await expect(renameDlg).toBeVisible()
      await renameDlg.getByRole('textbox').fill(renamedChild)
      await renameDlg.getByRole('button', { name: 'Save' }).click()
      await expect(renameDlg).toBeHidden()
      await expect(page.getByText('Folder renamed')).toBeVisible()

      // Move renamed child folder into parent folder via MoveModal
      await page.getByRole('button', { name: `More actions for ${renamedChild}` }).click()
      await page.getByRole('menuitem', { name: 'Move' }).click()
      const moveDlg = page.getByRole('dialog', { name: 'Move to folder' })
      await expect(moveDlg).toBeVisible()
      await moveDlg.getByRole('treeitem', { name: new RegExp(parentName) }).click()
      await moveDlg.getByRole('button', { name: 'Move here' }).click()
      await expect(moveDlg).toBeHidden()
      await expect(page.getByText('Folder moved')).toBeVisible()

      // Navigate into parent folder from sidebar tree and verify breadcrumb + moved child
      await sidebar.getByRole('button', { name: parentName, exact: true }).click()
      await expect(page).toHaveURL(/\/library\/f\/\d+$/)
      await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(parentName)
      await expect(page.getByRole('table', { name: 'Library items' })).toContainText(renamedChild)

      // Navigate back to My Library via breadcrumb and delete parent folder via ConfirmDialog
      await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('button', { name: 'My Library' }).click()
      await expect(page).toHaveURL(/\/library$/)
      await page.getByRole('button', { name: `More actions for ${parentName}` }).click()
      await page.getByRole('menuitem', { name: 'Delete' }).click()
      const confirmDlg = page.getByRole('dialog', { name: 'Delete folder' })
      await expect(confirmDlg).toBeVisible()
      await confirmDlg.getByRole('button', { name: 'Delete folder' }).click()
      await expect(confirmDlg).toBeHidden()
      await expect(page.getByText(`Deleted folder "${parentName}"`)).toBeVisible()

      expect(nativeDialogs).toEqual([])
      expect(errors).toEqual([])
    } finally {
      for (const id of cleanupIds) {
        await apiAs('owner', 'DELETE', `/library/folders/${id}/`).catch(() => undefined)
      }
    }
  })

  test('opens Inspector, Cite, and Share dialogs, runs live filter and inline semantic search, and supports bulk selection', async ({ page }) => {
    const errors = collectErrors(page)
    const nativeDialogs = await trackNativeDialogs(page)
    const readingDocId = seed().documents.reading

    // Stub semantic search so zero AI money is spent
    await page.route('**/library/documents/semantic_search/', (route: Route) =>
      route.fulfill({
        json: {
          count: 1,
          documents: [
            {
              id: readingDocId,
              title: 'reading.pdf',
              extracted_title: 'Zebrafish Retrieval Study',
              author: 'E2E Researcher',
              publication_year: 2025,
              page_count: 6,
              folder_path: '',
              created_at: new Date().toISOString(),
              similarity_score: 0.91,
              best_page: 2,
              matching_chunks: [
                { text: 'Zebrafish appear early in the gradient baseline corpus.', page_number: 2 },
              ],
            },
          ],
          web_clips: [],
        },
      }),
    )

    await page.goto('/library')
    const table = page.getByRole('table', { name: 'Library items' })
    await expect(table).toBeVisible()

    // Click first document row -> Inspector docks on desktop (>= 1200px) with AI Summary & actions
    const firstRow = table.locator('[data-row-key^="doc:"]').first()
    await firstRow.click()
    const inspector = page.getByRole('complementary', { name: 'Details inspector' })
    await expect(inspector).toBeVisible()
    await expect(inspector.getByRole('button', { name: 'Open PDF' })).toBeVisible()

    // Open Cite dialog from Inspector
    await inspector.getByRole('button', { name: 'Cite' }).click()
    const citeDialog = page.getByRole('dialog', { name: 'Cite' })
    await expect(citeDialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(citeDialog).toBeHidden()

    // Open Share dialog from Inspector
    await inspector.getByRole('button', { name: 'Share' }).click()
    const shareDialog = page.getByRole('dialog', { name: 'Share' })
    await expect(shareDialog).toBeVisible()
    await shareDialog.getByRole('button', { name: 'Done' }).click()
    await expect(shareDialog).toBeHidden()

    // Bulk selection -> floating bulk bar appears; Escape clears it
    await table.getByRole('checkbox', { name: 'Select all items' }).click()
    const bulkBar = page.getByTestId('bulk-action-bar')
    await expect(bulkBar).toBeVisible()
    await expect(bulkBar).toContainText(/selected/i)
    await page.keyboard.press('Escape')
    await expect(bulkBar).toBeHidden()

    // Quick Filter narrows rows live
    const filterInput = page.getByRole('searchbox', { name: 'Filter library' })
    await filterInput.fill('no-such-paper-xyz-999')
    await expect(page.getByText('No matching items')).toBeVisible()
    await page.getByRole('button', { name: 'Clear filters' }).click()
    await expect(table.locator('[data-row-key^="doc:"]').first()).toBeVisible()

    // Semantic mode queries stubbed pgvector endpoint and renders inline results (no modal)
    await page.getByRole('button', { name: 'Semantic', exact: true }).click()
    const semanticInput = page.getByRole('searchbox', { name: 'Semantic search' })
    await semanticInput.fill('zebrafish gradient')
    await semanticInput.press('Enter')
    await expect(page.getByRole('heading', { name: /semantic results for/i })).toBeVisible()
    await expect(page.getByText('Zebrafish Retrieval Study')).toBeVisible()
    await expect(page.getByText('91% match')).toBeVisible()
    await expect(page.getByText('p. 3')).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(table).toBeVisible()

    // Command palette opens with Ctrl+K and toggles Dark mode
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog', { name: 'Library commands' })
    await expect(palette).toBeVisible()
    await palette.getByRole('option', { name: /switch to dark mode/i }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    expect(nativeDialogs).toEqual([])
    expect(errors).toEqual([])
  })

  test('shows site-wide AI-paused banner and disables Semantic search when AI budget is exhausted', async ({ page }) => {
    const errors = collectErrors(page)
    const msg = "PaperPal's AI has reached today's spending limit and is paused until 00:00 UTC."
    await page.route('**/accounts/usage/', (route: Route) =>
      route.fulfill({ json: usagePayload({ aiEnabled: false, aiMessage: msg }) }),
    )

    await page.goto('/library')
    await expect(page.getByTestId('ai-paused-banner')).toContainText('spending limit')
    await expect(page.getByRole('button', { name: 'Semantic', exact: true })).toBeDisabled()
    expect(errors).toEqual([])
  })

  test('renders phone (390x844) layout with sidebar drawer, bottom inspector sheet, and no horizontal overflow', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/library')

    // No horizontal overflow on phone
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)

    // Sidebar opens as overlay Sheet drawer on phone
    await page.getByRole('button', { name: 'Toggle sidebar' }).click()
    const navDialog = page.getByRole('dialog', { name: 'Library navigation' })
    await expect(navDialog).toBeVisible()
    await navDialog.getByRole('button', { name: 'My Library' }).click()
    await expect(navDialog).toBeHidden()

    // Tapping a document opens bottom Sheet inspector
    await page.getByRole('button', { name: 'Toggle sidebar' }).click()
    await page.getByRole('dialog', { name: 'Library navigation' }).getByRole('button', { name: 'All Papers' }).click()
    const firstDoc = page.locator('[data-row-key^="doc:"]').first()
    await expect(firstDoc).toBeVisible()
    await firstDoc.click()
    const inspectorSheet = page.getByRole('dialog', { name: 'Item details' })
    await expect(inspectorSheet).toBeVisible()
    await expect(inspectorSheet.getByRole('button', { name: 'Open PDF' })).toBeVisible()

    expect(errors).toEqual([])
  })
})

/**
 * Upload tracking (specs/uploads.md Phase 1): the queue, its batch poll and the upload tray.
 * Every upload and status request is stubbed with page.route, so nothing is stored and no AI
 * money is spent.
 */
const PDF = (name: string) => ({ name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF\n') })
const isStatuses = (url: URL) => url.pathname.endsWith('/library/documents/processing_statuses/')

type StatusOverride = { status: string; error?: string; title?: string; note?: string; ai_skipped?: boolean }
const statusEntry = (id: number, s: StatusOverride) => ({
  id,
  status: s.status,
  progress: 0,
  error: s.error ?? '',
  note: s.note ?? '',
  ai_skipped: s.ai_skipped ?? false,
  title: s.title ?? '',
})

/** POST documents/ answers 201 with a pending document `id`. */
async function stubSingleUpload(page: Page, id: number, title = 'stub-paper') {
  await page.route('**/library/documents/', (route: Route) => {
    if (route.request().method() !== 'POST') return route.continue()
    return route.fulfill({
      status: 201,
      json: {
        id,
        title,
        folder: null,
        file_url: `/media/${title}.pdf`,
        size_bytes: 15,
        owner: 'e2e_owner',
        created_at: new Date().toISOString(),
        processing_status: 'pending',
        processing_progress: 0,
        my_role: 'owner',
      },
    })
  })
}

/** processing_statuses answers with whatever `answer(ids)` returns; every request's ids are recorded. */
async function stubStatuses(
  page: Page,
  answer: (ids: number[]) => { statuses: ReturnType<typeof statusEntry>[]; missing: number[] },
  { delayMs = 0 } = {},
) {
  const seen: string[] = []
  let inFlight = 0
  let maxInFlight = 0
  await page.route(isStatuses, async (route: Route) => {
    const ids = new URL(route.request().url()).searchParams.get('ids') ?? ''
    seen.push(ids)
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    inFlight -= 1
    await route.fulfill({ json: answer(ids.split(',').map(Number)) })
  })
  return { seen, maxInFlight: () => maxInFlight }
}

const tray = (page: Page) => page.getByRole('region', { name: 'Uploads' })

test.describe('Uploads: queue and tray (owner, stubbed)', () => {
  test.use({ storageState: storageState('owner') })

  test('the tray appears with the sidebar collapsed and as a pill + sheet at phone size', async ({ page }) => {
    const errors = collectErrors(page)
    await stubSingleUpload(page, 99991)
    await stubStatuses(page, (ids) => ({
      statuses: ids.map((id) => statusEntry(id, { status: 'summarizing', title: 'Stub Paper Title' })),
      missing: [],
    }))

    await page.goto('/library')
    await page.getByRole('button', { name: 'Toggle sidebar' }).click()
    await expect(page.getByRole('complementary', { name: 'Library sidebar' })).toBeHidden()

    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('stub-paper.pdf'))
    await expect(tray(page)).toBeVisible()
    // The poll upgrades the file name to the extracted title and shows the step, not a percentage.
    await expect(tray(page)).toContainText('Stub Paper Title')
    await expect(tray(page).getByRole('progressbar')).toHaveAttribute('aria-valuetext', 'Summarising, step 3 of 4')
    await expect(tray(page).getByRole('status')).toHaveText('Processing 1')
    // The tray is the feedback: no "uploaded" toast.
    await expect(page.getByText(/uploaded "stub-paper/i)).toHaveCount(0)

    // Collapse to the header, expand again.
    await tray(page).getByRole('button', { name: 'Collapse uploads' }).click()
    await expect(tray(page).getByTestId('upload-item')).toHaveCount(0)
    await tray(page).getByRole('button', { name: 'Expand uploads' }).click()
    await expect(tray(page).getByTestId('upload-item')).toHaveCount(1)

    // Phone: a pill above the safe area opens the list in a bottom sheet.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(tray(page)).toBeHidden()
    const pill = page.getByTestId('upload-pill')
    await expect(pill).toBeVisible()
    await expect(pill).toContainText('Processing 1')
    await pill.click()
    const sheet = page.getByRole('dialog', { name: 'Uploads' })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByTestId('upload-item')).toContainText('Stub Paper Title')
    expect(errors).toEqual([])
  })

  test('a paper that failed processing offers Retry and Delete, and Retry resumes to ready', async ({ page }) => {
    const errors = collectErrors(page)
    const id = 99992
    let phase: 'failed' | 'retried' = 'failed'
    let pollsSinceRetry = 0
    await stubSingleUpload(page, id, 'broken-scan')
    await stubStatuses(page, () => {
      if (phase === 'failed') return { statuses: [statusEntry(id, { status: 'failed', error: 'No text could be extracted' })], missing: [] }
      pollsSinceRetry += 1
      return {
        statuses: [statusEntry(id, pollsSinceRetry < 2 ? { status: 'embeddings' } : { status: 'completed', title: 'Recovered Scan' })],
        missing: [],
      }
    })
    let retries = 0
    await page.route(`**/library/documents/${id}/retry_processing/`, (route: Route) => {
      retries += 1
      phase = 'retried'
      return route.fulfill({ json: { status: 'pending', progress: 0, message: 'Processing restarted' } })
    })

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('broken-scan.pdf'))
    const item = tray(page).getByTestId('upload-item')
    await expect(item).toContainText('Failed: No text could be extracted')
    await expect(item).toHaveAttribute('data-phase', 'failed')
    // No plain dismiss for a failed paper: it still counts against the quotas.
    await expect(item.getByRole('button', { name: /^Dismiss/ })).toHaveCount(0)
    await expect(item.getByRole('button', { name: /^Delete/ })).toBeVisible()
    await expect(tray(page).getByRole('button', { name: 'Clear finished' })).toHaveCount(0)

    await item.getByRole('button', { name: /^Retry/ }).click()
    await expect(item).toHaveAttribute('data-phase', 'processing')
    await expect(item).toContainText('Indexing for search')
    await expect(item).toHaveAttribute('data-phase', 'ready')
    await expect(item).toContainText('Recovered Scan')
    await expect(item.getByRole('button', { name: 'Open' })).toBeVisible()
    expect(retries).toBe(1)
    // Inside the library the tray is the feedback; the "is ready" toast is for other pages.
    await expect(page.getByText(/is ready/)).toHaveCount(0)

    await tray(page).getByRole('button', { name: 'Clear finished' }).click()
    await expect(tray(page)).toBeHidden()
    expect(errors).toEqual([])
  })

  test('Delete on a failed paper confirms, deletes it and leaves the tray', async ({ page }) => {
    const errors = collectErrors(page)
    const id = 99996
    await stubSingleUpload(page, id, 'bad')
    await stubStatuses(page, () => ({ statuses: [statusEntry(id, { status: 'failed', error: 'Corrupt PDF' })], missing: [] }))
    let deletes = 0
    await page.route(`**/library/documents/${id}/`, (route: Route) => {
      if (route.request().method() !== 'DELETE') return route.continue()
      deletes += 1
      return route.fulfill({ status: 204, body: '' })
    })

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('bad.pdf'))
    const item = tray(page).getByTestId('upload-item')
    await expect(item).toContainText('Failed: Corrupt PDF')
    await item.getByRole('button', { name: /^Delete/ }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete paper' })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Delete' }).click()
    await expect(confirm).toBeHidden()
    await expect(tray(page)).toBeHidden()
    expect(deletes).toBe(1)
    expect(errors).toEqual([])
  })

  test('a document deleted while processing leaves the tray quietly (missing)', async ({ page }) => {
    const errors = collectErrors(page)
    const id = 99993
    let polls = 0
    await stubSingleUpload(page, id, 'doomed')
    const statuses = await stubStatuses(page, () => {
      polls += 1
      return polls === 1
        ? { statuses: [statusEntry(id, { status: 'extracting' })], missing: [] }
        : { statuses: [], missing: [id] }
    })

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('doomed.pdf'))
    await expect(tray(page).getByTestId('upload-item')).toContainText('Reading text')
    await expect(tray(page)).toBeHidden()
    // And polling stops: nothing is left to ask about.
    const count = statuses.seen.length
    await page.waitForTimeout(4500)
    expect(statuses.seen.length).toBe(count)
    expect(errors).toEqual([])
  })

  test('two processing papers are polled with one batch request at a time', async ({ page }) => {
    const errors = collectErrors(page)
    const legacyPolls: string[] = []
    await page.route('**/processing_status/', (route: Route) => {
      legacyPolls.push(route.request().url())
      return route.continue()
    })
    await page.route('**/library/documents/bulk_upload/', (route: Route) =>
      route.fulfill({
        status: 201,
        json: {
          created: [
            { id: 99994, title: 'first', folder: null, index: 0 },
            { id: 99995, title: 'second', folder: null, index: 1 },
          ],
          skipped: [],
          count: 2,
        },
      }),
    )
    const statuses = await stubStatuses(
      page,
      (ids) => ({ statuses: ids.map((id) => statusEntry(id, { status: 'ocr' })), missing: [] }),
      { delayMs: 600 },
    )

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles([PDF('first.pdf'), PDF('second.pdf')])
    await expect(tray(page).getByTestId('upload-item')).toHaveCount(2)
    await expect(tray(page).getByTestId('upload-item').first()).toContainText('Running OCR (scanned PDF)')
    await expect.poll(() => statuses.seen.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3)
    expect(new Set(statuses.seen)).toEqual(new Set(['99994,99995']))
    expect(statuses.maxInFlight()).toBe(1)
    expect(legacyPolls).toEqual([])
    expect(errors).toEqual([])
  })

  test('the saved list is per user and survives a reload', async ({ page, browser }) => {
    const errors = collectErrors(page)
    const ownerId = seed().userIds.owner
    const ownerKey = `pp.uploads.${ownerId}`
    await stubSingleUpload(page, 99997, 'kept')
    await stubStatuses(page, (ids) => ({ statuses: ids.map((id) => statusEntry(id, { status: 'metadata' })), missing: [] }))

    await page.goto('/library')
    // The old list, shared by every account on the browser, is removed on load.
    await page.evaluate(() => localStorage.setItem('upload_progress_state', '[{"id":1,"status":"pending"}]'))
    await page.reload()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('upload_progress_state'))).toBeNull()

    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('kept.pdf'))
    await expect(tray(page).getByTestId('upload-item')).toHaveAttribute('data-phase', 'processing')
    await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), ownerKey)).toContain('"docId":99997')
    await page.reload()
    await expect(tray(page).getByTestId('upload-item')).toContainText('Finding title and authors')

    // Another account on the same browser doesn't see (or poll) the owner's uploads.
    const saved = (await page.evaluate((key) => localStorage.getItem(key), ownerKey)) ?? ''
    const other = await browser.newContext({ storageState: storageState('commenter') })
    try {
      const otherPage = await other.newPage()
      const otherPolls: string[] = []
      await otherPage.route(isStatuses, (route: Route) => {
        otherPolls.push(route.request().url())
        return route.fulfill({ json: { statuses: [], missing: [] } })
      })
      await otherPage.goto('/library')
      await otherPage.evaluate(([key, value]) => localStorage.setItem(key, value), [ownerKey, saved])
      await otherPage.reload()
      await expect(otherPage.getByRole('table', { name: 'Library items' })).toBeVisible()
      await otherPage.waitForTimeout(3000)
      await expect(tray(otherPage)).toHaveCount(0)
      expect(otherPolls).toEqual([])
      // ...and leaves the owner's list alone.
      expect(await otherPage.evaluate((key) => localStorage.getItem(key), ownerKey)).toBe(saved)
    } finally {
      await other.close()
    }
    expect(errors).toEqual([])
  })
})
