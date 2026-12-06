/**
 * The library workspace against the real seeded index (specs/library-revamp.md §7, Phase 8):
 * - Canonical routes (`/library`, `/library/f/:id`, `/library/shared`, `/library/recent`,
 *   `/library/reading`, `/library/attention`) that survive a reload (and `/library/clips` redirects to `/library`)
 * - Folder create / rename / move / delete with zero native dialogs, and the sidebar folder menus
 * - Continue reading strip (the seeded part-read paper) and the viewer's context-keeping Back
 * - Hybrid click (title opens the PDF, row body previews the Details inspector), keyboard shortcuts
 * - Unified search: a nested paper found from the root, the `Only in <folder>` chip, and a stubbed
 *   semantic search whose passage opens the viewer at its page (`?page=N`)
 * - Needs attention: the seeded failed paper with Retry and Delete (both stubbed)
 * - Shared with me (commenter): a paper and a subfolder shared from inside the owner's private folder
 * - Phone (390x844): navigation sheet, tap to open, Details sheet, no horizontal overflow
 * - Upload queue + tray (stubbed; see the Uploads block at the end)
 *
 * The data comes from `seed_e2e` (see `Seed` in env.ts). Every AI call, retry and delete of a
 * seeded paper is stubbed with page.route, so the suite spends no AI money and leaves the seed
 * as it found it. The inspector, Move dialog and drag-and-drop are in library-manage.spec.ts.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, collectErrors, seed, shownPage, storageState } from './env'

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
    limits: { max_upload_mb: 20, max_bulk_files: 20, max_bulk_mb: 90, max_pages_per_doc: 60, max_query_chars: 1000, max_voice_seconds: 30, max_voice_mb: 1 },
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

// The seeded titles (seed_e2e.py): the library shows a paper's file name until it has an extracted title.
const TITLES = {
  text: '[e2e] text.pdf',
  nested: '[e2e] nested-shared.pdf',
  inSubfolder: '[e2e] in-subfolder.pdf',
  failed: '[e2e] failed.pdf',
  progress: '[e2e] progress.pdf',
  lab: '[e2e] Lab',
  subfolder: '[e2e] Shared subfolder',
}

const sidebarOf = (page: Page) => page.getByRole('complementary', { name: 'Library sidebar' })
const breadcrumbOf = (page: Page) => page.getByRole('navigation', { name: 'Breadcrumb' })
const tableOf = (page: Page) => page.getByRole('table', { name: 'Library items' })
const rowOf = (page: Page, key: string) => page.locator(`[data-row-key="${key}"]`)
const searchOf = (page: Page) => page.getByRole('searchbox', { name: 'Search library' })

/** Waits for the library's first rows (the index has loaded). */
async function openLibrary(page: Page, path = '/library') {
  await page.goto(path)
  await expect(tableOf(page).locator('[data-row-key]').first()).toBeVisible()
}

/** Waits until the viewer has applied the saved (or `?page=`) position. */
async function waitForViewer(page: Page) {
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

const viewerBack = (page: Page) => page.locator('[data-topbar]').getByRole('link', { name: /back/i })

test.describe('Library (owner, seeded index)', () => {
  test.use({ storageState: storageState('owner') })

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
    }).catch(() => undefined)
  })

  test('every library route is bookmarkable and survives a reload', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    const sidebar = sidebarOf(page)
    const views: Array<{ path: string; crumb: string; link?: string; treeItem?: string; row?: string }> = [
      { path: '/library', crumb: 'My Library', link: 'My Library', row: `folder:${s.folders.lab}` },
      { path: `/library/f/${s.folders.lab}`, crumb: TITLES.lab, treeItem: TITLES.lab, row: `doc:${s.documents.nested_shared}` },
      { path: '/library/shared', crumb: 'Shared with me', link: 'Shared with me' },
      { path: '/library/recent', crumb: 'Recently added', link: 'Recently added', row: `doc:${s.documents.progress}` },
      { path: '/library/reading', crumb: 'Continue reading', link: 'Continue reading', row: `doc:${s.documents.progress}` },
      { path: '/library/attention', crumb: 'Needs attention', link: 'Needs attention', row: `doc:${s.documents.failed}` },
    ]
    for (const view of views) {
      await page.goto(view.path)
      for (const pass of ['first visit', 'after reload']) {
        await expect(breadcrumbOf(page).locator('[aria-current="page"]'), `${view.path} ${pass}`).toHaveText(view.crumb)
        if (view.link) {
          await expect(sidebar.getByRole('link', { name: view.link, exact: false }).first()).toHaveAttribute('aria-current', 'page')
        }
        if (view.treeItem) {
          await expect(sidebar.getByRole('treeitem', { name: view.treeItem })).toHaveAttribute('aria-current', 'page')
        }
        if (view.row) await expect(rowOf(page, view.row)).toBeVisible()
        if (pass === 'first visit') await page.reload()
      }
      await expect(page).toHaveURL(new RegExp(`${view.path.replace(/\//g, '\\/')}$`))
    }
    // Legacy `/library/clips` redirects cleanly to `/library`.
    await page.goto('/library/clips')
    await expect(page).toHaveURL(/\/library$/)
    await expect(sidebar.getByRole('link', { name: /web clips/i })).toHaveCount(0)
    // The seeded subfolder is in the Lab folder, not at the root.
    await page.goto('/library')
    await expect(rowOf(page, `folder:${s.folders.shared_subfolder}`)).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('creates, navigates, renames, moves and deletes folders with zero native dialogs', async ({ page }) => {
    const errors = collectErrors(page)
    const nativeDialogs = await trackNativeDialogs(page)
    const stamp = Date.now()
    const parentName = `P2 Parent ${stamp}`
    const childName = `P2 Child ${stamp}`
    const renamedChild = `P2 Child Renamed ${stamp}`

    const cleanupIds: number[] = []
    try {
      await openLibrary(page)
      const sidebar = sidebarOf(page)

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
      await expect(page.getByText(/moved to/i)).toBeVisible()

      // Navigate into the parent from the sidebar tree: breadcrumb + moved child
      await sidebar.getByRole('treeitem', { name: parentName }).getByRole('link').click()
      await expect(page).toHaveURL(/\/library\/f\/\d+$/)
      await expect(breadcrumbOf(page)).toContainText(parentName)
      await expect(tableOf(page)).toContainText(renamedChild)

      // Back to My Library via the breadcrumb, then delete the parent via ConfirmDialog
      await breadcrumbOf(page).getByRole('link', { name: 'My Library' }).click()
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

  test('sidebar folders open a menu on right-click and expand to show their subfolders', async ({ page }) => {
    const errors = collectErrors(page)
    await openLibrary(page)
    const sidebar = sidebarOf(page)
    const lab = sidebar.getByRole('treeitem', { name: TITLES.lab })

    await expect(lab).toHaveAttribute('aria-expanded', 'false')
    await sidebar.getByRole('button', { name: `Expand ${TITLES.lab}` }).click()
    await expect(lab).toHaveAttribute('aria-expanded', 'true')
    await expect(sidebar.getByRole('treeitem', { name: TITLES.subfolder })).toBeVisible()
    // The expanded state is kept per user across reloads.
    await page.reload()
    await expect(sidebar.getByRole('treeitem', { name: TITLES.subfolder })).toBeVisible()

    await lab.click({ button: 'right' })
    const menu = page.getByRole('menu')
    for (const item of ['New subfolder', 'Rename', 'Move', 'Share', 'Delete']) {
      await expect(menu.getByRole('menuitem', { name: item, exact: true })).toBeVisible()
    }
    await menu.getByRole('menuitem', { name: 'New subfolder' }).click()
    const dlg = page.getByRole('dialog', { name: 'New subfolder' })
    await expect(dlg).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dlg).toBeHidden()

    // The hover ⋯ opens the same actions.
    await lab.hover()
    await sidebar.getByRole('button', { name: `Folder actions for ${TITLES.lab}` }).click()
    await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    expect(errors).toEqual([])
  })

  test('the Continue reading strip shows the part-read paper, follows its position and opens it', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    const id = s.documents.progress
    await openLibrary(page)
    const strip = page.getByTestId('continue-reading-strip')
    const card = strip.getByRole('link', { name: new RegExp(TITLES.progress.replace(/[[\].]/g, '\\$&')) })
    await expect(card).toContainText('p. 3 of 4')
    // The row carries the same progress and the seeded highlight.
    await expect(rowOf(page, `doc:${id}`)).toContainText('p. 3/4')

    // Reading further (here: going back a page) shows on the next load.
    const moved = await apiAs('owner', 'PUT', `/library/documents/${id}/reading-state/`, {
      page_index: 1, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0,
    })
    expect(moved.status).toBe(200)
    await page.reload()
    await expect(card).toContainText('p. 2 of 4')

    // The strip isn't shown inside folders or while searching.
    await searchOf(page).fill('progress')
    await expect(strip).toHaveCount(0)
    await searchOf(page).fill('')
    await expect(strip).toBeVisible()

    await card.click()
    await expect(page).toHaveURL(new RegExp(`/doc/${id}$`))
    await waitForViewer(page)
    expect(await shownPage(page)).toBe(2)

    // Read on to page 3, then leave with the browser's Back (not the viewer's): the library shows
    // the new page immediately from the in-memory SWR cache and optimistic overlay.
    await page.evaluate(() => {
      type S = { goToPage(i: number, o?: { behavior?: string }): void }
      ;(window as unknown as { __ppTest: { stage: S } }).__ppTest.stage.goToPage(2, { behavior: 'instant' })
    })
    await expect.poll(() => shownPage(page)).toBe(3)
    await page.goBack()
    await expect(page).toHaveURL(/\/library$/)
    await expect(card).toContainText('p. 3 of 4')
    await expect(rowOf(page, `doc:${id}`)).toContainText('p. 3/4')

    await page.goto(`/library/f/${s.folders.lab}`)
    await expect(rowOf(page, `doc:${s.documents.nested_shared}`)).toBeVisible()
    await expect(strip).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('returning from the viewer renders the library instantly with zero skeletons and updated page while refresh is in flight', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    const id = s.documents.progress

    // Start cleanly on page 2 so moving to page 3 leaves the seeded doc back on page 3.
    const reset = await apiAs('owner', 'PUT', `/library/documents/${id}/reading-state/`, {
      page_index: 1, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0,
    })
    expect(reset.status).toBe(200)

    await openLibrary(page)
    const strip = page.getByTestId('continue-reading-strip')
    const card = strip.getByRole('link', { name: new RegExp(TITLES.progress.replace(/[[\].]/g, '\\$&')) })
    await expect(card).toContainText('p. 2 of 4')

    await card.click()
    await expect(page).toHaveURL(new RegExp(`/doc/${id}$`))
    await waitForViewer(page)
    expect(await shownPage(page)).toBe(2)

    // Move to page 3 inside the viewer.
    await page.evaluate(() => {
      type S = { goToPage(i: number, o?: { behavior?: string }): void }
      ;(window as unknown as { __ppTest: { stage: S } }).__ppTest.stage.goToPage(2, { behavior: 'instant' })
    })
    await expect.poll(() => shownPage(page)).toBe(3)

    // Hold GET /library/index/ behind a manual gate so we deterministically inspect the warm
    // cached render BEFORE the background refresh returns, and verify no regression AFTER.
    let markIndexRequested!: () => void
    let releaseIndex!: () => void
    const indexRequested = new Promise<void>((resolve) => {
      markIndexRequested = resolve
    })
    const indexGate = new Promise<void>((resolve) => {
      releaseIndex = resolve
    })

    const indexPattern = '**/api/v1/library/index/'
    await page.route(indexPattern, async (route: Route) => {
      markIndexRequested()
      await indexGate
      await route.continue()
    })

    try {
      const indexResponse = page.waitForResponse(
        (res) => res.url().includes('/api/v1/library/index/') && res.status() === 200,
      )
      await viewerBack(page).click()
      await expect(page).toHaveURL(/\/library$/)

      // While GET /library/index/ is still pending: zero skeletons, real rows + updated page 3.
      await indexRequested
      await expect(page.locator('[aria-label="Loading library"]')).toHaveCount(0)
      await expect(card).toContainText('p. 3 of 4')
      await expect(rowOf(page, `doc:${id}`)).toContainText('p. 3/4')

      // Release the delayed background refresh and confirm no stale-page regression afterward.
      releaseIndex()
      await indexResponse
      await expect(page.locator('[aria-label="Loading library"]')).toHaveCount(0)
      await expect(card).toContainText('p. 3 of 4')
      await expect(rowOf(page, `doc:${id}`)).toContainText('p. 3/4')
    } finally {
      releaseIndex()
      await page.unroute(indexPattern)
    }

    expect(errors).toEqual([])
  })

  test('returning from the viewer restores the library list scroll position', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 1280, height: 320 })
    await openLibrary(page)

    const scroller = tableOf(page).locator('..')
    // Scroll to the bottom so the last document row is visible in the viewport (avoiding
    // Playwright auto-scrolling when clicking its title link).
    const scrolledTop = await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight
      return el.scrollTop
    })
    expect(scrolledTop).toBeGreaterThan(60)

    const lastDocLink = tableOf(page).locator('[data-row-key^="doc:"]').last().getByRole('link').first()
    await expect(lastDocLink).toBeVisible()
    const scrollBeforeClick = await scroller.evaluate((el) => el.scrollTop)
    expect(scrollBeforeClick).toBeGreaterThan(60)

    await lastDocLink.click()
    await expect(page).toHaveURL(/\/doc\/\d+$/)
    await waitForViewer(page)

    await viewerBack(page).click()
    await expect(page).toHaveURL(/\/library$/)
    await expect(page.locator('[aria-label="Loading library"]')).toHaveCount(0)

    const restoredTop = await scroller.evaluate((el) => el.scrollTop)
    expect(Math.abs(restoredTop - scrollBeforeClick)).toBeLessThanOrEqual(4)
    expect(errors).toEqual([])
  })

  test('row clicks preview in the inspector, the title opens the PDF, and Cite/Share/bulk selection work', async ({ page }) => {
    const errors = collectErrors(page)
    const nativeDialogs = await trackNativeDialogs(page)
    const s = seed()
    await openLibrary(page)
    const row = rowOf(page, `doc:${s.documents.text}`)

    // Row body -> Inspector docks on desktop (>= 1200px); the page doesn't change.
    await row.click({ position: { x: 6, y: 6 } })
    const inspector = page.getByRole('complementary', { name: 'Details inspector' })
    await expect(inspector).toBeVisible()
    await expect(inspector.getByRole('heading', { name: TITLES.text })).toBeVisible()
    await expect(inspector.getByRole('button', { name: 'Open PDF' })).toBeVisible()
    await expect(page).toHaveURL(/\/library$/)

    // A part-read paper offers Resume instead.
    await rowOf(page, `doc:${s.documents.progress}`).click({ position: { x: 6, y: 6 } })
    await expect(inspector.getByRole('button', { name: /^Resume on p\. \d$/ })).toBeVisible()

    await row.click({ position: { x: 6, y: 6 } })
    await inspector.getByRole('button', { name: 'Cite' }).click()
    const citeDialog = page.getByRole('dialog', { name: 'Cite' })
    await expect(citeDialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(citeDialog).toBeHidden()

    await inspector.getByRole('button', { name: 'Share' }).click()
    const shareDialog = page.getByRole('dialog', { name: 'Share' })
    await expect(shareDialog).toBeVisible()
    await shareDialog.getByRole('button', { name: 'Done' }).click()
    await expect(shareDialog).toBeHidden()

    // Bulk selection -> floating bulk bar appears; Escape clears it
    await page.getByRole('checkbox', { name: 'Select all items' }).click()
    const bulkBar = page.getByTestId('bulk-action-bar')
    await expect(bulkBar).toBeVisible()
    await expect(bulkBar).toContainText(/selected/i)
    await page.keyboard.press('Escape')
    await expect(bulkBar).toBeHidden()

    // The title is a real link: one click opens the PDF, and Back comes home.
    await row.getByRole('link', { name: TITLES.text }).click()
    await expect(page).toHaveURL(new RegExp(`/doc/${s.documents.text}$`))
    await waitForViewer(page)
    await viewerBack(page).click()
    await expect(page).toHaveURL(/\/library$/)

    // Double-clicking the row body opens it too (once the strip above the rows has loaded).
    await expect(page.getByTestId('continue-reading-strip')).toBeVisible()
    await rowOf(page, `doc:${s.documents.text}`).dblclick({ position: { x: 6, y: 6 } })
    await expect(page).toHaveURL(new RegExp(`/doc/${s.documents.text}$`))
    await waitForViewer(page)
    await page.goBack()

    // Command palette opens with Ctrl+K and toggles Dark mode
    await expect(tableOf(page)).toBeVisible()
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog', { name: 'Library commands' })
    await expect(palette).toBeVisible()
    await palette.getByRole('option', { name: /switch to dark mode/i }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    expect(nativeDialogs).toEqual([])
    expect(errors).toEqual([])
  })

  test('keyboard: j/k move focus, Space selects, I toggles the inspector, / and Esc search, Enter opens', async ({ page }) => {
    const errors = collectErrors(page)
    await openLibrary(page)
    const rows = tableOf(page).locator('[data-row-key]')
    const focused = tableOf(page).locator('[data-row-key][data-focused="true"]')

    await page.keyboard.press('j')
    await expect(rows.nth(0)).toHaveAttribute('data-focused', 'true')
    await page.keyboard.press('j')
    await expect(rows.nth(1)).toHaveAttribute('data-focused', 'true')
    await page.keyboard.press('ArrowUp')
    await expect(rows.nth(0)).toHaveAttribute('data-focused', 'true')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('k')
    await expect(focused).toHaveCount(1)
    const key = (await focused.getAttribute('data-row-key'))!

    await page.keyboard.press(' ')
    const bulkBar = page.getByTestId('bulk-action-bar')
    await expect(bulkBar).toContainText('1 selected')
    await page.keyboard.press('Escape')
    await expect(bulkBar).toBeHidden()

    const inspector = page.getByRole('complementary', { name: 'Details inspector' })
    await page.keyboard.press('i')
    await expect(inspector).toBeVisible()
    await page.keyboard.press('i')
    await expect(inspector).toBeHidden()

    // "/" focuses the search box; Esc clears the query.
    await page.keyboard.press('/')
    await expect(searchOf(page)).toBeFocused()
    await page.keyboard.type('zzz-no-such-paper')
    await expect(page.getByText('No matching titles or metadata')).toBeVisible()
    await expect(page).toHaveURL(/q=zzz-no-such-paper/)
    await page.keyboard.press('Escape')
    await expect(searchOf(page)).toHaveValue('')
    await expect(page).not.toHaveURL(/q=/)

    await page.keyboard.press('Control+k')
    await expect(page.getByRole('dialog', { name: 'Library commands' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Library commands' })).toBeHidden()

    // Enter opens the focused row: a folder in the library, a paper in the viewer.
    await expect(rowOf(page, key)).toHaveAttribute('data-focused', 'true')
    await page.keyboard.press('Enter')
    const [kind, id] = key.split(':')
    await expect(page).toHaveURL(new RegExp(kind === 'folder' ? `/library/f/${id}$` : `/doc/${id}$`))
    expect(errors).toEqual([])
  })

  test('search finds a nested paper from the root, scopes to a folder, and semantic passages open at their page', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    const searches: Array<Record<string, unknown>> = []
    await page.route('**/library/documents/semantic_search/', (route: Route) => {
      searches.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({
        json: {
          count: 1,
          documents: [
            {
              id: s.documents.nested_shared,
              title: TITLES.nested,
              extracted_title: '',
              author: '',
              publication_year: null,
              page_count: 2,
              folder_path: TITLES.lab,
              created_at: new Date().toISOString(),
              similarity_score: 0.87,
              best_page: 1,
              matching_chunks: [{ text: 'Transformer embedding gradient baseline corpus token retrieval.', page_number: 1 }],
            },
          ],
          web_clips: [],
        },
      })
    })

    // From the root: the whole library is searched, so a paper two folders down is found.
    await openLibrary(page)
    await searchOf(page).fill('in-subfolder')
    const nested = rowOf(page, `doc:${s.documents.in_subfolder}`)
    await expect(nested).toBeVisible()
    await expect(nested).toContainText(`${TITLES.lab} / ${TITLES.subfolder}`)
    await expect(nested.locator('mark')).toHaveText('in-subfolder')
    await expect(breadcrumbOf(page)).toContainText('Search')
    await expect(page).toHaveURL(/\/library\?q=in-subfolder$/)

    // Inside Lab: still global until "Only in" is pressed, then only Lab's subtree.
    await page.goto(`/library/f/${s.folders.lab}?q=e2e`)
    await expect(rowOf(page, `doc:${s.documents.text}`)).toBeVisible()
    const scope = page.getByRole('button', { name: `Only in ${TITLES.lab}` })
    await expect(scope).toHaveAttribute('aria-pressed', 'false')
    await scope.click()
    await expect(scope).toHaveAttribute('aria-pressed', 'true')
    await expect(page).toHaveURL(/in=folder/)
    await expect(rowOf(page, `doc:${s.documents.text}`)).toHaveCount(0)
    await expect(rowOf(page, `doc:${s.documents.nested_shared}`)).toBeVisible()
    await expect(rowOf(page, `doc:${s.documents.in_subfolder}`)).toBeVisible()
    await expect(rowOf(page, `folder:${s.folders.shared_subfolder}`)).toBeVisible()
    const scopedUrl = page.url()

    // Enter (no row arrow-selected) searches passages by meaning, scoped to the folder.
    await expect(page.getByTestId('semantic-search-row')).toContainText('Search passages by meaning')
    await searchOf(page).press('Enter')
    await expect(page.getByRole('heading', { name: /semantic results for/i })).toBeVisible()
    expect(searches).toHaveLength(1)
    expect(searches[0]).toMatchObject({ query: 'e2e', folder_id: s.folders.lab })
    await expect(page.getByText('Strong match')).toBeVisible()

    // Back returns to the text results, and the passage opens the viewer at its page.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(rowOf(page, `doc:${s.documents.nested_shared}`)).toBeVisible()
    await searchOf(page).press('Enter')
    const passage = page.getByRole('link', { name: /Open at page/ })
    await expect(passage).toContainText('p. 2')
    await passage.click()
    await expect(page).toHaveURL(new RegExp(`/doc/${s.documents.nested_shared}`))
    await waitForViewer(page)
    expect(await shownPage(page)).toBe(2)
    await expect(page).not.toHaveURL(/page=/) // applied once, then dropped so a reload resumes normally

    // Viewer Back restores the exact library URL, query and scope included.
    await viewerBack(page).click()
    await expect(page).toHaveURL(scopedUrl)
    await expect(searchOf(page)).toHaveValue('e2e')
    await expect(page.getByRole('button', { name: `Only in ${TITLES.lab}` })).toHaveAttribute('aria-pressed', 'true')
    expect(errors).toEqual([])
  })

  test('Needs attention lists the failed paper with Retry and Delete', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    const id = s.documents.failed
    let retries = 0
    let deletes = 0
    await page.route(`**/library/documents/${id}/retry_processing/`, (route: Route) => {
      retries += 1
      return route.fulfill({ json: { status: 'pending', progress: 0, message: 'Processing restarted' } })
    })
    await page.route('**/library/documents/processing_statuses/**', (route: Route) =>
      route.fulfill({ json: { statuses: [{ id, status: 'extracting', progress: 0, error: '', note: '', ai_skipped: false, title: '' }], missing: [] } }),
    )
    await page.route(`**/library/documents/${id}/`, (route: Route) => {
      if (route.request().method() !== 'DELETE') return route.continue()
      deletes += 1
      return route.fulfill({ status: 204, body: '' })
    })

    await openLibrary(page)
    const link = sidebarOf(page).getByRole('link', { name: /Needs attention/ })
    await expect(link).toContainText('1')
    await link.click()
    await expect(page).toHaveURL(/\/library\/attention$/)

    const row = rowOf(page, `doc:${id}`)
    await expect(row).toContainText('Failed')
    await expect(row).toContainText('No text could be extracted from this PDF.')
    await expect(tableOf(page).locator('[data-row-key]')).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Retry all' })).toBeVisible()

    await row.getByRole('button', { name: `Retry processing ${TITLES.failed}` }).click()
    await expect.poll(() => retries).toBe(1)
    await expect(page.getByRole('region', { name: 'Uploads' }).getByTestId('upload-item')).toBeVisible()

    await row.getByRole('button', { name: `More actions for ${TITLES.failed}` }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    const confirm = page.getByRole('dialog', { name: 'Delete document' })
    await confirm.getByRole('button', { name: 'Delete' }).click()
    await expect(confirm).toBeHidden()
    await expect(page.getByText('Document deleted')).toBeVisible()
    expect(deletes).toBe(1)
    expect(errors).toEqual([])
  })

  test('the AI-paused banner shows and the semantic search row is disabled', async ({ page }) => {
    const errors = collectErrors(page)
    const msg = "PaperPal's AI has reached today's spending limit and is paused until 00:00 UTC."
    await page.route('**/accounts/usage/', (route: Route) =>
      route.fulfill({ json: usagePayload({ aiEnabled: false, aiMessage: msg }) }),
    )

    await openLibrary(page)
    await expect(page.getByTestId('ai-paused-banner')).toContainText('spending limit')
    await searchOf(page).fill('zebrafish')
    const semanticRow = page.getByTestId('semantic-search-row')
    await expect(semanticRow).toBeDisabled()
    await expect(semanticRow).toContainText('AI paused')
    expect(errors).toEqual([])
  })

  test('row hover actions hide after the ⋯ menu is closed with the mouse, but stay for keyboard focus', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 })
    await openLibrary(page)
    const trigger = page.locator('[role="row"] button[aria-label^="More actions for"]').first()
    const actions = trigger.locator('xpath=..')
    await trigger.locator('xpath=ancestor::*[@role="row"][1]').hover()
    await expect(actions).toHaveCSS('opacity', '1')

    // Mouse: open the menu, click empty space, move away: the actions hide.
    await trigger.click()
    await expect(page.getByRole('menu')).toBeVisible()
    await page.mouse.click(5, 880)
    await expect(page.getByRole('menu')).toBeHidden()
    await page.mouse.move(5, 880)
    await expect(actions).toHaveCSS('opacity', '0')

    // Keyboard: Escape gives focus back to ⋯ and the actions stay visible.
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('menu')).toBeHidden()
    await expect(trigger).toBeFocused()
    await expect(actions).toHaveCSS('opacity', '1')
  })

  test('phone (390x844): navigation sheet, tap to open, Details sheet and no horizontal overflow', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await page.setViewportSize({ width: 390, height: 844 })
    await openLibrary(page)

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)

    // The breadcrumb fits in the top bar, down to a 360 px phone (Galaxy S25), without clipping or scrolling.
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      const crumb = breadcrumbOf(page)
      await expect(crumb.locator('[aria-current="page"]')).toHaveText('My Library')
      const fit = await crumb.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
      expect(fit.scroll, `breadcrumb at ${width}px`).toBeLessThanOrEqual(fit.client)
    }
    await page.setViewportSize({ width: 390, height: 844 })

    // The sidebar is a left sheet; picking a destination closes it.
    await page.getByRole('button', { name: 'Toggle sidebar' }).click()
    let nav = page.getByRole('dialog', { name: 'Library navigation' })
    await expect(nav).toBeVisible()
    await nav.getByRole('link', { name: 'Shared with me' }).click()
    await expect(nav).toBeHidden()
    await expect(page).toHaveURL(/\/library\/shared$/)
    await page.getByRole('button', { name: 'Toggle sidebar' }).click()
    nav = page.getByRole('dialog', { name: 'Library navigation' })
    await nav.getByRole('link', { name: 'My Library' }).click()
    await expect(nav).toBeHidden()
    await expect(page).toHaveURL(/\/library$/)

    // Picking an action from a row's ⋯ menu opens that dialog without also opening Item details
    const doc = rowOf(page, `doc:${s.documents.text}`)
    await doc.getByRole('button', { name: /^More actions for/ }).click()
    await page.getByRole('menuitem', { name: 'Share' }).click()
    await expect(page.getByRole('dialog', { name: 'Share' })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Item details' })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Share' })).toBeHidden()

    // ⋯ → Details opens the bottom sheet.
    await doc.getByRole('button', { name: /^More actions for/ }).click()
    await page.getByRole('menuitem', { name: 'Details' }).click()
    const sheet = page.getByRole('dialog', { name: 'Item details' })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Open PDF' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()

    // Tapping the row itself opens the PDF directly.
    await doc.click({ position: { x: 6, y: 6 } })
    await expect(page).toHaveURL(new RegExp(`/doc/${s.documents.text}$`))
    expect(errors).toEqual([])
  })
})

test.describe('Library (commenter): Shared with me', () => {
  test.use({ storageState: storageState('commenter') })

  test("shows a paper and a subfolder shared from inside the owner's private folder at its root", async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()

    // The index never names the owner's private folder.
    const index = await apiAs<{ folders: Array<{ id: number; parent: number | null }>; documents: Array<{ id: number; folder: number | null }> }>(
      'commenter', 'GET', '/library/index/',
    )
    expect(index.data.folders.some((f) => f.id === s.folders.lab)).toBe(false)
    expect(index.data.folders.find((f) => f.id === s.folders.shared_subfolder)?.parent).toBeNull()
    expect(index.data.documents.find((d) => d.id === s.documents.nested_shared)?.folder).toBeNull()
    expect(index.data.documents.some((d) => d.id === s.documents.failed)).toBe(false)

    await openLibrary(page, '/library/shared')
    const nested = rowOf(page, `doc:${s.documents.nested_shared}`)
    await expect(nested).toBeVisible()
    await expect(nested).toContainText('by Owner')
    await expect(rowOf(page, `folder:${s.folders.shared_subfolder}`)).toBeVisible()
    await expect(rowOf(page, `doc:${s.documents.text}`)).toBeVisible()
    await expect(page.getByText(TITLES.lab)).toHaveCount(0)

    // The sidebar's Shared tree lists the subfolder with its owner's name, and its menu is the shared one.
    const sidebar = sidebarOf(page)
    const expandShared = sidebar.getByRole('button', { name: 'Expand Shared with me folders' })
    if (await expandShared.count()) await expandShared.click()
    const treeItem = sidebar.getByRole('treeitem', { name: TITLES.subfolder })
    await expect(treeItem).toContainText('Owner')
    await treeItem.click({ button: 'right' })
    for (const item of ['Open', 'Shared with', 'Remove from shared']) {
      await expect(page.getByRole('menu').getByRole('menuitem', { name: item, exact: true })).toBeVisible()
    }
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/library/f/${s.folders.shared_subfolder}$`))
    await expect(breadcrumbOf(page)).toContainText('Shared with me')
    await expect(breadcrumbOf(page).locator('[aria-current="page"]')).toHaveText(TITLES.subfolder)
    await expect(rowOf(page, `doc:${s.documents.in_subfolder}`)).toBeVisible()

    // Opening a shared paper and coming Back returns to Shared with me's folder.
    await rowOf(page, `doc:${s.documents.in_subfolder}`).getByRole('link', { name: TITLES.inSubfolder }).click()
    await expect(page).toHaveURL(new RegExp(`/doc/${s.documents.in_subfolder}$`))
    await waitForViewer(page)
    await viewerBack(page).click()
    await expect(page).toHaveURL(new RegExp(`/library/f/${s.folders.shared_subfolder}$`))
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

  test('cancelling a processing upload from the tray immediately removes its cached library row', async ({ page }) => {
    const errors = collectErrors(page)
    const id = 99992
    let indexFetches = 0
    await page.route('**/library/index/', async (route: Route) => {
      indexFetches += 1
      const response = await route.fetch()
      const data = await response.json()
      if (indexFetches >= 2) {
        data.documents.push({
          id,
          title: 'ghost-check',
          extracted_title: '',
          author: '',
          publication_year: null,
          page_count: null,
          size_bytes: 1024,
          folder: null,
          created_at: new Date().toISOString(),
          my_role: 'owner',
          is_shared: false,
          owner_name: null,
          processing_status: 'pending',
          processing_error: '',
          ai_skipped: false,
          last_read_at: null,
          last_read_page: null,
          has_note: false,
          annotation_count: 0,
        })
      }
      return route.fulfill({ response, json: data })
    })
    await stubSingleUpload(page, id, 'ghost-check')
    await stubStatuses(page, () => ({ statuses: [statusEntry(id, { status: 'extracting' })], missing: [] }))
    let cancels = 0
    await page.route(`**/library/documents/${id}/cancel_processing/`, (route: Route) => {
      cancels += 1
      return route.fulfill({ status: 200, json: { message: 'Document processing canceled and deleted' } })
    })

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('ghost-check.pdf'))
    const item = tray(page).getByTestId('upload-item')
    await expect(item).toContainText('Reading text')
    // Wait until the post-upload index refresh has cached the pending document row underneath.
    await expect.poll(() => indexFetches).toBeGreaterThanOrEqual(2)

    await item.getByRole('button', { name: /^Cancel/ }).click()
    await expect(tray(page)).toBeHidden()
    await expect(page.locator(`[data-row-key="doc:${id}"]`)).toHaveCount(0)
    await expect(page.getByTestId('upload-placeholder-row')).toHaveCount(0)
    expect(cancels).toBe(1)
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
    let bulkCalls = 0
    await page.route('**/processing_status/', (route: Route) => {
      legacyPolls.push(route.request().url())
      return route.continue()
    })
    await page.route('**/library/documents/bulk_upload/', (route: Route) => {
      bulkCalls += 1
      return route.continue()
    })
    const ids = [99994, 99995]
    let nextIdx = 0
    await page.route('**/library/documents/', (route: Route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const id = ids[nextIdx++] ?? 99999
      return route.fulfill({
        status: 201,
        json: {
          id,
          title: `doc-${id}`,
          folder: null,
          file_url: `/media/doc-${id}.pdf`,
          size_bytes: 15,
          owner: 'e2e_owner',
          created_at: new Date().toISOString(),
          processing_status: 'pending',
          processing_progress: 0,
          my_role: 'owner',
        },
      })
    })
    const statuses = await stubStatuses(
      page,
      (reqIds) => ({ statuses: reqIds.map((id) => statusEntry(id, { status: 'ocr' })), missing: [] }),
      { delayMs: 600 },
    )

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles([PDF('first.pdf'), PDF('second.pdf')])
    await expect(tray(page).getByTestId('upload-item')).toHaveCount(2)
    await expect(tray(page).getByTestId('upload-item').first()).toContainText('Running OCR (scanned PDF)')
    await expect.poll(() => statuses.seen.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(3)
    const normalized = statuses.seen.map((s) => s.split(',').sort().join(','))
    expect(normalized.some((s) => s === '99994,99995')).toBe(true)
    expect(statuses.maxInFlight()).toBe(1)
    expect(bulkCalls).toBe(0)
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

  test('byte progress moves while uploading and cancel aborts the in-flight request', async ({ page }) => {
    const errors = collectErrors(page)
    const abortedUrls: string[] = []
    page.on('requestfailed', (req) => {
      if (req.url().includes('/library/documents/') && req.method() === 'POST') {
        abortedUrls.push(req.failure()?.errorText ?? '')
      }
    })

    // CDP Fetch.requestPaused holds XHR before Chromium emits upload progress events, so emit a
    // real upload ProgressEvent on the XHR while the stubbed route holds the request open.
    await page.addInitScript(() => {
      const origOpen = XMLHttpRequest.prototype.open
      const origSend = XMLHttpRequest.prototype.send
      XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: unknown[]) {
        ;(this as XMLHttpRequest & { __ppMethod?: string; __ppUrl?: string }).__ppMethod = method
        ;(this as XMLHttpRequest & { __ppMethod?: string; __ppUrl?: string }).__ppUrl = String(url)
        return origOpen.apply(this, [method, url, ...rest] as Parameters<typeof origOpen>)
      }
      XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
        const meta = this as XMLHttpRequest & { __ppMethod?: string; __ppUrl?: string }
        const result = origSend.call(this, body)
        if (meta.__ppMethod?.toUpperCase() === 'POST' && meta.__ppUrl?.includes('/library/documents/')) {
          let aborted = false
          this.addEventListener('abort', () => {
            aborted = true
          })
          setTimeout(() => {
            if (aborted) return
            this.upload.dispatchEvent(
              new ProgressEvent('progress', { lengthComputable: true, loaded: 128 * 1024, total: 256 * 1024 }),
            )
          }, 120)
        }
        return result
      }
    })

    let releaseUpload!: () => void
    const uploadHeld = new Promise<void>((resolve) => {
      releaseUpload = resolve
    })
    await page.route('**/library/documents/', async (route: Route) => {
      if (route.request().method() !== 'POST') return route.continue()
      await uploadHeld
      await route.fulfill({ status: 201, json: { id: 99981, title: 'slow', folder: null, processing_status: 'pending' } }).catch(() => undefined)
    })

    await page.goto('/library')
    const bigBuf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(256 * 1024 - 16, 0x20), Buffer.from('\n%%EOF\n')])
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles({
      name: 'slow-upload.pdf',
      mimeType: 'application/pdf',
      buffer: bigBuf,
    })

    const item = tray(page).getByTestId('upload-item')
    await expect(item).toHaveAttribute('data-phase', 'uploading')
    // Upload progress updates aria-valuetext and byte label.
    await expect(item.getByRole('progressbar')).toHaveAttribute('aria-valuetext', 'Uploading, 50%')
    await expect(item).toContainText('Uploading 128 of 256 KB')

    // beforeunload warns while an upload is in flight.
    const blockedWhileUploading = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true })
      return !window.dispatchEvent(ev)
    })
    expect(blockedWhileUploading).toBe(true)

    // Cancel mid-upload aborts the request and removes the item from tray and placeholder list.
    await item.getByRole('button', { name: 'Cancel slow-upload.pdf' }).click()
    await expect(tray(page)).toBeHidden()
    await expect(page.getByTestId('upload-placeholder-row')).toHaveCount(0)
    await expect.poll(() => abortedUrls.length).toBeGreaterThanOrEqual(1)
    expect(abortedUrls[0]).toContain('ABORTED')

    const blockedAfterCancel = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true })
      return !window.dispatchEvent(ev)
    })
    expect(blockedAfterCancel).toBe(false)

    releaseUpload()
    expect(errors).toEqual([])
  })

  test('picked PDFs send one request per file with at most 3 in flight at once', async ({ page }) => {
    const errors = collectErrors(page)
    let inFlight = 0
    let maxInFlight = 0
    let postCount = 0
    let nextId = 97000
    await page.route('**/library/documents/', async (route: Route) => {
      if (route.request().method() !== 'POST') return route.continue()
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      postCount += 1
      const id = nextId++
      await new Promise((r) => setTimeout(r, 250))
      inFlight -= 1
      await route.fulfill({
        status: 201,
        json: { id, title: `p-${id}`, folder: null, processing_status: 'pending' },
      })
    })
    await stubStatuses(page, (ids) => ({
      statuses: ids.map((id) => statusEntry(id, { status: 'extracting' })),
      missing: [],
    }))

    await page.goto('/library')
    await page
      .locator('input[type="file"][accept*="pdf"]')
      .setInputFiles([PDF('1.pdf'), PDF('2.pdf'), PDF('3.pdf'), PDF('4.pdf'), PDF('5.pdf')])

    await expect(tray(page).getByTestId('upload-item')).toHaveCount(5)
    await expect.poll(() => postCount, { timeout: 10_000 }).toBe(5)
    expect(maxInFlight).toBeLessThanOrEqual(3)
    expect(maxInFlight).toBeGreaterThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test('a 25-file folder is sent as 2 sequential batches (20 + 5)', async ({ page }) => {
    const errors = collectErrors(page)
    const usage = usagePayload()
    usage.quotas.documents = { used: 0, limit: 100, remaining: 100, period: 'total' }
    await page.route('**/accounts/usage/', (route: Route) => route.fulfill({ json: usage }))

    const batchSizes: number[] = []
    let inFlight = 0
    let maxInFlight = 0
    let nextId = 98000
    await page.route('**/library/documents/bulk_upload/', async (route: Route) => {
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      const body = route.request().postData() ?? ''
      const count = (body.match(/name="files"/g) ?? []).length
      batchSizes.push(count)
      await new Promise((r) => setTimeout(r, 150))
      inFlight -= 1
      const created = Array.from({ length: count }, (_, index) => ({
        id: nextId++,
        title: `f-${index}`,
        folder: null,
        index,
      }))
      await route.fulfill({ status: 201, json: { created, skipped: [], count } })
    })
    await stubStatuses(page, (ids) => ({
      statuses: ids.map((id) => statusEntry(id, { status: 'extracting' })),
      missing: [],
    }))

    await page.goto('/library')
    await expect(page.getByRole('table', { name: 'Library items' })).toBeVisible()

    // Drive the hidden webkitdirectory input with 25 File objects carrying webkitRelativePath.
    await page.evaluate(() => {
      const input = document.querySelector('input[webkitdirectory]') as HTMLInputElement
      const dt = new DataTransfer()
      for (let i = 1; i <= 25; i++) {
        const file = new File(['%PDF-1.4\n%%EOF\n'], `paper-${i}.pdf`, { type: 'application/pdf' })
        Object.defineProperty(file, 'webkitRelativePath', { value: `Corpus/Sub/paper-${i}.pdf` })
        dt.items.add(file)
      }
      input.files = dt.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await expect(tray(page).getByTestId('upload-item')).toHaveCount(25)
    await expect.poll(() => batchSizes.length, { timeout: 15_000 }).toBe(2)
    expect(batchSizes).toEqual([20, 5])
    expect(maxInFlight).toBe(1)
    expect(errors).toEqual([])
  })

  test('a folder is also split by size so no request passes max_bulk_mb', async ({ page }) => {
    const errors = collectErrors(page)
    const usage = usagePayload()
    usage.quotas.documents = { used: 0, limit: 100, remaining: 100, period: 'total' }
    usage.limits.max_bulk_mb = 0.25 // 256 KB: two 100 KB files fit, a third doesn't
    await page.route('**/accounts/usage/', (route: Route) => route.fulfill({ json: usage }))

    const batchSizes: number[] = []
    const bodyBytes: number[] = []
    let nextId = 97000
    await page.route('**/library/documents/bulk_upload/', async (route: Route) => {
      const body = route.request().postDataBuffer() ?? Buffer.alloc(0)
      const count = (body.toString('latin1').match(/name="files"/g) ?? []).length
      batchSizes.push(count)
      bodyBytes.push(body.length)
      const created = Array.from({ length: count }, (_, index) => ({ id: nextId++, title: `s-${index}`, folder: null, index }))
      await route.fulfill({ status: 201, json: { created, skipped: [], count } })
    })
    await stubStatuses(page, (ids) => ({
      statuses: ids.map((id) => statusEntry(id, { status: 'extracting' })),
      missing: [],
    }))

    await page.goto('/library')
    await expect(page.getByRole('table', { name: 'Library items' })).toBeVisible()

    await page.evaluate(() => {
      const input = document.querySelector('input[webkitdirectory]') as HTMLInputElement
      const dt = new DataTransfer()
      for (let i = 1; i <= 5; i++) {
        const bytes = new Uint8Array(100 * 1024).fill(0x20)
        const file = new File([bytes], `sized-${i}.pdf`, { type: 'application/pdf' })
        Object.defineProperty(file, 'webkitRelativePath', { value: `Sized/sized-${i}.pdf` })
        dt.items.add(file)
      }
      input.files = dt.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })

    await expect(tray(page).getByTestId('upload-item')).toHaveCount(5)
    await expect.poll(() => batchSizes.length, { timeout: 15_000 }).toBe(3)
    expect(batchSizes).toEqual([2, 2, 1])
    // Each request carries at most 256 KB of PDFs plus a little multipart framing.
    for (const size of bodyBytes) expect(size).toBeLessThan(256 * 1024 + 4096)
    expect(errors).toEqual([])
  })

  test('an oversized file is refused before sending with zero network requests', async ({ page }) => {
    const errors = collectErrors(page)
    const usage = usagePayload()
    usage.limits.max_upload_mb = 1
    await page.route('**/accounts/usage/', (route: Route) => route.fulfill({ json: usage }))

    let uploadRequests = 0
    await page.route('**/library/documents/', (route: Route) => {
      if (route.request().method() === 'POST') {
        uploadRequests += 1
        return route.fulfill({ status: 500, json: { detail: 'should not be called' } })
      }
      return route.continue()
    })

    const usageLoaded = page.waitForResponse((res) => res.url().includes('/accounts/usage/'))
    await page.goto('/library')
    await usageLoaded

    const oversized = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1.5 * 1024 * 1024, 0x20)])
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles({
      name: 'too-big.pdf',
      mimeType: 'application/pdf',
      buffer: oversized,
    })

    await expect(page.getByText(/1 file wasn't uploaded/i)).toBeVisible()
    await expect(page.getByText(/too-big\.pdf/i)).toBeVisible()
    await expect(page.getByText(/1 MB per PDF/i)).toBeVisible()
    await expect(tray(page)).toHaveCount(0)
    expect(uploadRequests).toBe(0)
    expect(errors).toEqual([])
  })

  test('a placeholder row appears at the top of the list and is replaced by the real row', async ({ page }) => {
    const errors = collectErrors(page)
    const id = 99988
    let completed = false

    await stubSingleUpload(page, id, 'graduating')
    // The library lists papers from the index: add the stub paper to it once it has completed.
    await page.route('**/library/index/', async (route: Route) => {
      const res = await route.fetch()
      const index = (await res.json()) as { documents: Array<Record<string, unknown>> }
      if (completed && !index.documents.some((d) => d.id === id)) {
        const now = new Date().toISOString()
        index.documents.unshift({
          id,
          title: 'graduating',
          extracted_title: 'Placeholder Graduated Paper',
          author: 'Test Author',
          publication_year: 2026,
          journal: '',
          doi: '',
          folder: null,
          created_at: now,
          updated_at: now,
          my_role: 'owner',
          is_shared: false,
          owner_name: null,
          processing_status: 'completed',
          ai_skipped: false,
          processing_error: '',
          page_count: 4,
          size_bytes: 15,
          last_read_at: null,
          last_read_page: null,
          annotation_count: 0,
          has_note: false,
        })
      }
      await route.fulfill({ response: res, json: index })
    })

    let polls = 0
    await stubStatuses(page, () => {
      polls += 1
      if (polls < 2) return { statuses: [statusEntry(id, { status: 'extracting' })], missing: [] }
      completed = true
      return {
        statuses: [statusEntry(id, { status: 'completed', title: 'Placeholder Graduated Paper' })],
        missing: [],
      }
    })

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('graduating.pdf'))

    const table = page.getByRole('table', { name: 'Library items' })
    const placeholder = table.getByTestId('upload-placeholder-row')
    await expect(placeholder).toHaveCount(1)
    await expect(placeholder).toContainText('graduating.pdf')
    await expect(placeholder).toContainText('Reading text')
    // Placeholder rows are not selectable.
    await expect(placeholder.getByRole('checkbox')).toHaveCount(0)

    // Once completed, the real row appears and the placeholder disappears with no duplicate.
    await expect(table.locator(`[data-row-key="doc:${id}"]`)).toContainText('Placeholder Graduated Paper')
    await expect(table.getByTestId('upload-placeholder-row')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('Open is enabled from metadata onwards in both the tray and placeholder row', async ({ page }) => {
    const errors = collectErrors(page)
    const id = 99989
    let stage: 'ocr' | 'metadata' = 'ocr'

    await stubSingleUpload(page, id, 'early-open')
    await stubStatuses(page, () => ({
      statuses: [
        statusEntry(
          id,
          stage === 'ocr'
            ? { status: 'ocr' }
            : { status: 'metadata', title: 'Early Readable Paper' },
        ),
      ],
      missing: [],
    }))

    await page.goto('/library')
    await page.locator('input[type="file"][accept*="pdf"]').setInputFiles(PDF('early-open.pdf'))

    const trayItem = tray(page).getByTestId('upload-item')
    const placeholder = page.getByTestId('upload-placeholder-row')
    await expect(trayItem).toContainText('Running OCR (scanned PDF)')
    // Not readable yet during OCR.
    await expect(trayItem.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)
    await expect(placeholder.getByRole('button', { name: 'Open', exact: true })).toHaveCount(0)

    // Advance to metadata: Open becomes available and title upgrades.
    stage = 'metadata'
    await expect(trayItem).toContainText('Early Readable Paper')
    await expect(trayItem).toContainText('Ready to read · AI in a moment')
    await expect(trayItem.getByRole('button', { name: 'Open', exact: true })).toBeVisible()
    await expect(placeholder.getByRole('button', { name: 'Open', exact: true })).toBeVisible()

    await trayItem.getByRole('button', { name: 'Open', exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`/doc/${id}$`))
    expect(errors).toEqual([])
  })
})

test.describe('Articles & Editorial Reader View', () => {
  test.use({ storageState: storageState('owner') })

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
      localStorage.removeItem('pp-viewer-theme')
    }).catch(() => undefined)
  })

  test('renders articles in folders, filters with All/Papers/Articles pill, and supports move & delete', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    const clipId = 77001
    let clipFolder: number | null = s.folders.lab
    let clipDeleted = false

    const baseIndexRes = await apiAs<Record<string, unknown>>('owner', 'GET', '/library/index/')

    await page.route('**/api/v1/library/index/', async (route) => {
      const data = {
        ...baseIndexRes.data,
        web_clips: clipDeleted
          ? []
          : [
              {
                id: clipId,
                url: 'https://distill.pub/2020/circuits/zoom-in/',
                title: 'Zoom In: An Introduction to Circuits',
                author: 'Chris Olah',
                domain: 'distill.pub',
                site_name: 'Distill',
                published_date: '2020-03-10',
                excerpt: 'An editorial guide to mechanistic interpretability.',
                reading_time_minutes: 8,
                folder: clipFolder,
                created_at: new Date().toISOString(),
                my_role: 'owner',
                is_shared: false,
                owner_name: null,
                processing_status: 'completed',
                has_embeddings: true,
              },
            ],
      }
      await route.fulfill({ json: data })
    })

    await page.route(`**/api/v1/library/web-clips/${clipId}/`, async (route) => {
      const method = route.request().method()
      if (method === 'GET') {
        await route.fulfill({
          json: {
            id: clipId,
            owner: 'e2e_owner',
            url: 'https://distill.pub/2020/circuits/zoom-in/',
            title: 'Zoom In: An Introduction to Circuits',
            author: 'Chris Olah',
            domain: 'distill.pub',
            site_name: 'Distill',
            published_date: '2020-03-10',
            excerpt: 'An editorial guide to mechanistic interpretability.',
            reading_time_minutes: 8,
            folder: clipFolder,
            summary: 'Circuits in vision models form meaningful visual features.',
            extracted_text: 'Circuits in vision models.',
            content_markdown: '## Circuits\n\nCircuits in vision models.',
            created_at: new Date().toISOString(),
            last_accessed: new Date().toISOString(),
            access_count: 1,
            has_embeddings: true,
            processing_status: 'completed',
            my_role: 'owner',
            is_shared: false,
          },
        })
        return
      }
      if (method === 'PATCH') {
        const body = route.request().postDataJSON() as { folder?: number | null }
        if ('folder' in body) clipFolder = body.folder ?? null
        await route.fulfill({
          json: {
            id: clipId,
            owner: 'e2e_owner',
            url: 'https://distill.pub/2020/circuits/zoom-in/',
            title: 'Zoom In: An Introduction to Circuits',
            author: 'Chris Olah',
            domain: 'distill.pub',
            site_name: 'Distill',
            published_date: '2020-03-10',
            excerpt: 'An editorial guide to mechanistic interpretability.',
            reading_time_minutes: 8,
            folder: clipFolder,
            summary: 'Circuits in vision models form meaningful visual features.',
            created_at: new Date().toISOString(),
            last_accessed: new Date().toISOString(),
            access_count: 1,
            has_embeddings: true,
            processing_status: 'completed',
            my_role: 'owner',
            is_shared: false,
          },
        })
        return
      }
      if (method === 'DELETE') {
        clipDeleted = true
        await route.fulfill({ status: 204, body: '' })
        return
      }
      await route.continue()
    })

    // Visit folder containing both a paper and the article.
    await page.goto(`/library/f/${s.folders.lab}`)
    const pill = page.getByTestId('type-filter-pill')
    await expect(pill).toBeVisible()
    await expect(rowOf(page, `webclip:${clipId}`)).toBeVisible()
    await expect(rowOf(page, `doc:${s.documents.nested_shared}`)).toBeVisible()

    // Filter to Articles only -> hides paper, keeps article.
    await pill.getByRole('button', { name: 'Articles' }).click()
    await expect(rowOf(page, `webclip:${clipId}`)).toBeVisible()
    await expect(rowOf(page, `doc:${s.documents.nested_shared}`)).toHaveCount(0)

    // Filter to Papers only -> hides article, keeps paper.
    await pill.getByRole('button', { name: 'Papers' }).click()
    await expect(rowOf(page, `doc:${s.documents.nested_shared}`)).toBeVisible()
    await expect(rowOf(page, `webclip:${clipId}`)).toHaveCount(0)

    // Back to All -> click article row to open Article Inspector.
    await pill.getByRole('button', { name: 'All' }).click()
    await rowOf(page, `webclip:${clipId}`).click()
    await expect(page.getByText('Circuits in vision models form meaningful visual features.')).toBeVisible()

    // Move article to My Library root via row menu.
    await page.getByRole('button', { name: 'More actions for Zoom In: An Introduction to Circuits' }).click()
    await page.getByRole('menuitem', { name: /^Move/i }).click()
    const moveDlg = page.getByRole('dialog', { name: /Move/i })
    await expect(moveDlg).toBeVisible()
    await moveDlg.getByRole('treeitem', { name: /My Library/i }).first().click()
    await moveDlg.getByRole('button', { name: /Move here/i }).click()
    await expect(moveDlg).toBeHidden()
    await expect(rowOf(page, `webclip:${clipId}`)).toHaveCount(0)

    // Visit My Library root -> article appears -> delete it cleanly.
    await page.goto('/library')
    await expect(rowOf(page, `webclip:${clipId}`)).toBeVisible()
    await page.getByRole('button', { name: 'More actions for Zoom In: An Introduction to Circuits' }).click()
    await page.getByRole('menuitem', { name: /^Delete$/i }).click()
    const delDlg = page.getByRole('dialog')
    await delDlg.getByRole('button', { name: /Delete/i }).click()
    await expect(rowOf(page, `webclip:${clipId}`)).toHaveCount(0)
    // Filter pill disappears automatically when no articles remain.
    await expect(page.getByTestId('type-filter-pill')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('Editorial Reader View renders Markdown, switches themes, streams synced AI with library links, cites, and returns cleanly', async ({
    page,
  }) => {
    const errors = collectErrors(page)
    const s = seed()
    const clipId = 77002
    let currentTitle = 'Mechanistic Interpretability Notes'

    const baseIndexRes = await apiAs<Record<string, unknown>>('owner', 'GET', '/library/index/')

    await page.route('**/api/v1/library/index/', async (route) => {
      const data = {
        ...baseIndexRes.data,
        web_clips: [
          {
            id: clipId,
            url: 'https://transformer-circuits.pub/2022/toy_model/index.html',
            title: currentTitle,
            author: 'Nelson Elhage, Chris Olah',
            domain: 'transformer-circuits.pub',
            site_name: 'Transformer Circuits',
            published_date: '2022-09-14',
            excerpt: 'How neural networks represent more features than dimensions.',
            reading_time_minutes: 12,
            folder: s.folders.lab,
            created_at: new Date().toISOString(),
            my_role: 'owner',
            is_shared: false,
            owner_name: null,
            processing_status: 'completed',
            has_embeddings: true,
          },
        ],
      }
      await route.fulfill({ json: data })
    })

    await page.route(`**/api/v1/library/web-clips/${clipId}/`, async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as { title?: string }
        if (body.title) currentTitle = body.title
      }
      await route.fulfill({
        json: {
          id: clipId,
          owner: 'e2e_owner',
          url: 'https://transformer-circuits.pub/2022/toy_model/index.html',
          title: currentTitle,
          author: 'Nelson Elhage, Chris Olah',
          domain: 'transformer-circuits.pub',
          site_name: 'Transformer Circuits',
          published_date: '2022-09-14',
          excerpt: 'How neural networks represent more features than dimensions.',
          reading_time_minutes: 12,
          folder: s.folders.lab,
          summary: 'Superposition lets models pack sparse features into fewer dimensions.',
          extracted_text: 'Superposition in toy models.',
          content_markdown:
            '## Superposition Hypothesis\n\nNeural networks can represent **more features than dimensions** when features are sparse.\n\n> Polysemantic neurons arise naturally from superposition.',
          created_at: new Date().toISOString(),
          last_accessed: new Date().toISOString(),
          access_count: 2,
          has_embeddings: true,
          processing_status: 'completed',
          my_role: 'owner',
          is_shared: false,
        },
      })
    })

    const chatRequests: Array<{ query: string; web_clip_id?: number; include_library?: boolean }> = []
    const clearRequests: Array<{ web_clip_id?: number; document_id?: number }> = []

    await page.route(`**/api/v1/library/web-clips/${clipId}/chat_history/`, async (route) => {
      // Backend returns newest-first (-created_at); UI must display chronologically oldest -> newest.
      await route.fulfill({
        json: [
          {
            id: 902,
            user_question: 'Second synced follow-up',
            ai_response: 'Follow-up answer from extension.',
            sources: [],
            related_documents: [],
            created_at: '2026-12-06T10:05:00Z',
          },
          {
            id: 901,
            user_question: 'Synced question from extension',
            ai_response: 'Previously answered in the Chrome extension.',
            sources: [],
            related_documents: [],
            created_at: '2026-12-06T10:00:00Z',
          },
        ],
      })
    })

    await page.route('**/api/v1/library/ai-conversations/clear/', async (route) => {
      clearRequests.push(route.request().postDataJSON() as { web_clip_id?: number; document_id?: number })
      await route.fulfill({ json: { deleted: 3 } })
    })

    await page.route('**/api/v1/library/ai-conversations/chat_with_content/', async (route) => {
      const body = route.request().postDataJSON() as { query: string; web_clip_id?: number; include_library?: boolean }
      chatRequests.push(body)
      const articleSources = [
        {
          index: 1,
          page: null,
          text: 'Polysemantic neurons arise naturally when models represent more features than dimensions.',
        },
      ]
      const relatedDocs = [
        {
          id: s.documents.nested_shared,
          title: 'Related Lab Paper',
          type: 'document',
          similarity_score: 0.91,
          best_page: 2,
          excerpt: 'Corroborating findings on sparse feature geometry.',
        },
      ]
      const sse = [
        `event: related\ndata: ${JSON.stringify({
          related_documents: relatedDocs,
          sources: articleSources,
        })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'Superposition packs sparse features ' })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'into shared directions [1].' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({
          conversation_id: 902 + chatRequests.length,
          web_clip_id: clipId,
          is_new_clip: false,
          ai_response: 'Superposition packs sparse features into shared directions [1].',
          sources: articleSources,
          related_documents: relatedDocs,
        })}\n\n`,
      ].join('')
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
        body: sse,
      })
    })

    // Navigate from the Lab folder into `/article/:id`.
    await page.goto(`/library/f/${s.folders.lab}`)
    await rowOf(page, `webclip:${clipId}`).getByRole('link', { name: currentTitle }).click()
    await expect(page).toHaveURL(new RegExp(`/article/${clipId}$`))

    // Editorial prose & summary tab render cleanly.
    const prose = page.getByTestId('article-prose')
    await expect(prose.getByRole('heading', { name: 'Superposition Hypothesis' })).toBeVisible()
    await expect(prose).toContainText('Polysemantic neurons arise naturally')
    await expect(page.getByText('Superposition lets models pack sparse features')).toBeVisible()

    // Inline title edit persists via PATCH.
    await page.locator('header').getByRole('button', { name: currentTitle }).click()
    const titleInput = page.getByRole('textbox', { name: 'Article title' })
    await titleInput.fill('Superposition Study Notes')
    await titleInput.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'Superposition Study Notes' })).toBeVisible()

    // Reading theme switches to Sepia and stays isolated to the reader.
    const themeGroup = page.getByRole('radiogroup', { name: 'Reading theme' })
    await themeGroup.getByRole('radio', { name: 'Sepia theme' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')

    // Ask AI tab shows extension-synced history in chronological order (oldest -> newest).
    await page.getByRole('tab', { name: 'Ask AI' }).click()
    const qaArticles = page.locator('aside article[aria-label="Question and answer"]')
    await expect(qaArticles).toHaveCount(2)
    await expect(qaArticles.nth(0)).toContainText('Synced question from extension')
    await expect(qaArticles.nth(1)).toContainText('Second synced follow-up')

    // Streaming a new answer renders inline [1] citation chip + qualitative related pill + passage flash on click.
    await page.getByPlaceholder('Ask about this article…').fill('Why does superposition happen?')
    await page.getByRole('button', { name: 'Send question' }).click()
    await expect(qaArticles).toHaveCount(3)
    const latestAnswer = qaArticles.nth(2)
    await expect(latestAnswer).toContainText('Superposition packs sparse features into shared directions')
    const citationChip = latestAnswer.locator('[data-citation="1"]')
    await expect(citationChip).toBeVisible()
    await citationChip.click()
    await expect(prose.locator('[data-passage-flash="true"]')).toContainText('Polysemantic neurons arise naturally')

    const relCards = latestAnswer.getByTestId('related-library-cards')
    await expect(relCards).toContainText('Strong match')
    await expect(relCards).toContainText('Corroborating findings')
    const relLink = relCards.getByRole('link', { name: /Related Lab Paper.*p\. 2/i })
    await expect(relLink).toBeVisible()
    await expect(relLink).toHaveAttribute('href', `/doc/${s.documents.nested_shared}?page=2`)

    // Retry re-submits the question
    await latestAnswer.getByRole('button', { name: 'Retry' }).click()
    await expect.poll(() => chatRequests.length).toBe(2)
    expect(chatRequests[1].query).toBe('Why does superposition happen?')

    // Clear conversation confirms and posts { web_clip_id } to bulk clear endpoint
    await page.getByRole('button', { name: 'Clear conversation' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Clear conversation' }).click()
    await expect.poll(() => clearRequests.length).toBe(1)
    expect(clearRequests[0]).toEqual({ web_clip_id: clipId })
    await expect(page.getByText('Ask PaperPal about this article')).toBeVisible()

    // Cite tab switches styles instantaneously.
    await page.getByRole('tab', { name: 'Cite' }).click()
    await expect(page.getByTestId('article-citation-text')).toContainText('Elhage, N., & Olah, C.')
    await page.getByRole('radio', { name: 'BibTeX' }).click()
    await expect(page.getByTestId('article-citation-text')).toContainText('@online{elhage2022,')

    // Back button returns to the originating folder and clears the Sepia theme override.
    await page.getByRole('link', { name: 'Back to library' }).click()
    await expect(page).toHaveURL(new RegExp(`/library/f/${s.folders.lab}$`))
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    expect(errors).toEqual([])
  })
})
