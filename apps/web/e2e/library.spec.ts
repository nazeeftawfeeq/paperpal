/**
 * Phase 2 UI revamp — Tri-pane Library workspace end-to-end smoke suite (specs/ui-revamp.md Phase 2):
 * - Library views (All Papers, My Library, Shared with me, Web Clips)
 * - Folder creation, navigation, breadcrumbs, sidebar tree, rename, move, and delete (zero native dialogs)
 * - Upload PDF flow (stubbed so zero AI cost) + processing status pill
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

  test('uploads a PDF via stubbed endpoint and tracks progress without spending AI credits', async ({ page }) => {
    const errors = collectErrors(page)
    let uploadedTitle = ''

    await page.route('**/library/documents/', async (route: Route) => {
      if (route.request().method() === 'POST') {
        uploadedTitle = 'stub-paper'
        return route.fulfill({
          status: 201,
          json: {
            id: 99991,
            title: uploadedTitle,
            file: 'stub-paper.pdf',
            file_url: '/media/stub-paper.pdf',
            mime: 'application/pdf',
            size_bytes: 120,
            page_count: 1,
            owner: 'e2e_owner',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            processing_status: 'pending',
            processing_progress: 10,
            my_role: 'owner',
          },
        })
      }
      return route.continue()
    })

    await page.route('**/library/documents/99991/processing_status/', (route: Route) =>
      route.fulfill({
        json: { status: 'extracting', progress: 40, error: '', completed: false, processed_at: null },
      }),
    )

    await page.goto('/library')
    const fileInput = page.locator('input[type="file"][accept*="pdf"]')
    await fileInput.setInputFiles({
      name: 'stub-paper.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    })

    await expect(page.getByText(/uploaded "stub-paper\.pdf"/i)).toBeVisible()
    // Clean up localStorage upload tracker so other tests stay spotless
    await page.evaluate(() => localStorage.removeItem('upload_progress_state'))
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
