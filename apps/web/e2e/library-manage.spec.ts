/**
 * Library revamp Phases 6–7 (specs/library-revamp.md §5.7–§5.9): the Details inspector (lazy
 * detail, reading progress + Resume, clamped summary, key-term semantic search, inline metadata
 * edit, folder and multi-select views, tablet overlay), the zero-fetch Move dialog, and native
 * drag-and-drop (rows onto folder rows, sidebar folders, My Library and breadcrumbs, the
 * move-and-unshare confirmation, OS files onto a sidebar folder).
 *
 * The library index and every write are stubbed with page.route, so the seeded e2e documents
 * (shared with the other roles and used by other specs) are never moved, and no AI money is spent.
 */
import { expect, test, type Page, type Request, type Route } from '@playwright/test'
import { collectErrors, storageState } from './env'

const NOW = new Date().toISOString()
const HOUR_AGO = new Date(Date.now() - 3600_000).toISOString()

type Role = 'owner' | 'commenter' | 'viewer'

function folder(id: number, name: string, parent: number | null, my_role: Role = 'owner') {
  return { id, name, parent, my_role, is_shared: my_role !== 'owner', owner_name: my_role === 'owner' ? null : 'Sam Lab', created_at: NOW }
}

function doc(id: number, title: string, folderId: number | null, extra: Record<string, unknown> = {}) {
  return {
    id,
    title: `${title.toLowerCase().replace(/\W+/g, '-')}.pdf`,
    extracted_title: title,
    author: 'Ada Lovelace, Alan Turing',
    publication_year: 2017,
    journal: 'NeurIPS',
    doi: '10.5555/3295222',
    folder: folderId,
    created_at: NOW,
    updated_at: NOW,
    my_role: 'owner',
    is_shared: false,
    owner_name: null,
    processing_status: 'completed',
    ai_skipped: false,
    processing_error: '',
    page_count: 15,
    size_bytes: 2_097_152,
    last_read_at: null,
    last_read_page: null,
    annotation_count: 0,
    has_note: false,
    ...extra,
  }
}

// Owned: Thesis (> Chapters), Archive. Shared with me: Lab.
const THESIS = 910001
const CHAPTERS = 910002
const ARCHIVE = 910003
const LAB = 910009
const ATTENTION = 920001
const RESNET = 920002
const SHARED_DOC = 920003
const LONG_SUMMARY = Array.from({ length: 14 }, (_, i) => `Sentence ${i + 1} explains how attention replaces recurrence entirely.`).join(' ')

function libraryIndex() {
  return {
    generated_at: NOW,
    folders: [
      folder(THESIS, 'Thesis', null),
      folder(CHAPTERS, 'Chapters', THESIS),
      folder(ARCHIVE, 'Archive', null),
      folder(LAB, 'Lab', null, 'viewer'),
    ],
    documents: [
      doc(ATTENTION, 'Attention Is All You Need', null, {
        last_read_at: HOUR_AGO,
        last_read_page: 4,
        annotation_count: 3,
        has_note: true,
      }),
      doc(RESNET, 'Deep Residual Learning', THESIS, { is_shared: true }),
      doc(SHARED_DOC, 'Lab Protocol', LAB, { my_role: 'viewer', is_shared: true, owner_name: 'Sam Lab' }),
    ],
  }
}

function fullDocument(base: ReturnType<typeof doc>, patch: Record<string, unknown> = {}) {
  return {
    ...base,
    file: '',
    file_url: '',
    mime: 'application/pdf',
    owner: 'e2e_owner',
    summary: LONG_SUMMARY,
    key_terms: ['self-attention', 'positional encoding', 'multi-head attention'],
    was_ocr_processed: false,
    processing_progress: 100,
    ...patch,
  }
}

function usagePayload() {
  const q = (used: number, limit: number) => ({ used, limit, remaining: limit - used, period: 'day' })
  return {
    date: NOW.slice(0, 10),
    resets_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
    exempt: false,
    shared_pool: false,
    ai: { enabled: true, reason: null, message: null },
    uploads: { enabled: true, reason: null, message: null },
    quotas: {
      ai_questions: q(1, 30),
      voice: q(0, 15),
      clips: q(0, 10),
      documents: { used: 3, limit: 15, remaining: 12, period: 'total' },
      storage: { used: 1024, limit: 100 * 1024 * 1024, remaining: 100 * 1024 * 1024 - 1024, period: 'total', unit: 'bytes' },
      ocr_pages: { used: 0, limit: 100, remaining: 100, period: 'total' },
    },
    limits: { max_upload_mb: 20, max_bulk_files: 20, max_bulk_mb: 90, max_pages_per_doc: 60, max_query_chars: 1000, max_voice_seconds: 30, max_voice_mb: 1 },
  }
}

interface Recorded {
  method: string
  path: string
  query: string
  body: unknown
}

/**
 * Stubs the library API. `moves` collects every PATCH that changes a folder; `documentPatch`
 * answers PATCH /documents/<id>/ (return a status to refuse it).
 */
async function stubLibrary(
  page: Page,
  opts: {
    onMove?: (r: Recorded) => { status: number; json: unknown } | undefined
    /** Holds every move PATCH this long, so the progress toast is visible. */
    moveDelayMs?: number
  } = {},
) {
  const requests: Recorded[] = []
  const docs = new Map(libraryIndex().documents.map((d) => [d.id, d]))

  await page.route('**/api/v1/accounts/usage/', (route) => route.fulfill({ json: usagePayload() }))
  await page.route('**/api/v1/library/**', async (route: Route) => {
    const req: Request = route.request()
    const url = new URL(req.url())
    const path = url.pathname.replace(/^.*\/api\/v1/, '')
    let body: unknown = null
    try {
      body = req.postDataJSON()
    } catch {
      body = req.postData()
    }
    const rec: Recorded = { method: req.method(), path, query: url.search, body }
    requests.push(rec)

    if (path === '/library/index/') return route.fulfill({ json: libraryIndex() })
    if (path.startsWith('/library/document-shares/') || path.startsWith('/library/folder-shares/')) {
      return route.fulfill({
        json: [
          { id: 1, role: 'commenter', created_at: NOW, user: { id: 2, username: 'grace', first_name: 'Grace', last_name: 'Hopper', email: 'g@example.com' } },
        ],
      })
    }
    if (path === '/library/documents/semantic_search/') {
      return route.fulfill({ json: { count: 0, documents: [], web_clips: [] } })
    }
    const docMatch = /^\/library\/documents\/(\d+)\/$/.exec(path)
    if (docMatch) {
      const base = docs.get(Number(docMatch[1]))
      if (!base) return route.fulfill({ status: 404, json: { detail: 'Not found.' } })
      if (rec.method === 'GET') return route.fulfill({ json: fullDocument(base) })
      if (rec.method === 'PATCH') {
        const patch = (body ?? {}) as Record<string, unknown>
        if ('folder' in patch) {
          if (opts.moveDelayMs) await new Promise((r) => setTimeout(r, opts.moveDelayMs))
          const answer = opts.onMove?.(rec)
          if (answer) return route.fulfill({ status: answer.status, json: answer.json })
        }
        return route.fulfill({ json: fullDocument(base, patch) })
      }
    }
    const folderMatch = /^\/library\/folders\/(\d+)\/$/.exec(path)
    if (folderMatch && rec.method === 'PATCH') {
      if (opts.moveDelayMs) await new Promise((r) => setTimeout(r, opts.moveDelayMs))
      const answer = opts.onMove?.(rec)
      if (answer) return route.fulfill({ status: answer.status, json: answer.json })
      return route.fulfill({ json: { id: Number(folderMatch[1]), name: 'moved', parent: (body as { parent?: number }).parent ?? null } })
    }
    if (path === '/library/documents/' && rec.method === 'POST') {
      return route.fulfill({ status: 201, json: fullDocument(doc(930001, 'Uploaded', null, { processing_status: 'pending' })) })
    }
    if (path.startsWith('/library/documents/processing_statuses/')) {
      return route.fulfill({ json: { statuses: [], missing: [] } })
    }
    if (path.startsWith('/library/web-clips/')) return route.fulfill({ json: [] })
    return route.fulfill({ json: {} })
  })
  return requests
}

const movesIn = (requests: Recorded[]) =>
  requests.filter((r) => r.method === 'PATCH' && r.body && typeof r.body === 'object' && ('folder' in (r.body as object) || 'parent' in (r.body as object)))

async function openLibrary(page: Page, path = '/library') {
  await page.goto(path)
  await expect(page.getByRole('table', { name: 'Library items' }).locator('[data-row-key]').first()).toBeVisible()
}

const row = (page: Page, key: string) => page.locator(`[data-row-key="${key}"]`)

test.describe('Library inspector, Move dialog and drag-and-drop (stubbed)', () => {
  test.use({ storageState: storageState('owner') })

  test('the paper inspector shows reading progress, a clamped summary, key terms and saves inline metadata', async ({ page }) => {
    const errors = collectErrors(page)
    const requests = await stubLibrary(page)
    await openLibrary(page)

    // Row body click previews in the docked inspector (desktop).
    await row(page, `doc:${ATTENTION}`).click({ position: { x: 6, y: 6 } })
    const inspector = page.getByRole('complementary', { name: 'Details inspector' })
    await expect(inspector).toBeVisible()
    await expect(inspector.getByRole('heading', { name: 'Attention Is All You Need' })).toBeVisible()

    // Reading progress + Resume CTA + study cues come straight from the index.
    await expect(inspector.getByRole('progressbar', { name: 'Reading progress' })).toBeVisible()
    await expect(inspector).toContainText('Page 4 of 15')
    await expect(inspector.getByRole('button', { name: 'Resume on p. 4' })).toBeVisible()
    await expect(inspector).toContainText('3 annotations')
    await expect(inspector).toContainText('Notebook')

    // Lazy detail: clamped summary with Show more, key-term chips.
    const summary = inspector.getByTestId('inspector-summary')
    await expect(summary).toContainText('Sentence 1')
    await expect(summary).toHaveClass(/line-clamp-5/)
    await inspector.getByRole('button', { name: 'Show more' }).click()
    await expect(summary).not.toHaveClass(/line-clamp-5/)
    await expect(inspector.getByRole('button', { name: 'Show less' })).toBeVisible()
    await expect(inspector.getByRole('button', { name: 'self-attention' })).toBeVisible()

    // An unshared paper never asks for its shares.
    expect(requests.some((r) => r.path.startsWith('/library/document-shares/'))).toBe(false)
    await expect(inspector).toContainText('Private — only you have access.')

    // Inline metadata editor: invalid year is refused locally, a valid save PATCHes and updates the row.
    await inspector.getByRole('button', { name: 'Edit metadata' }).click()
    const form = inspector.getByRole('form', { name: 'Edit metadata' })
    await form.getByLabel('Title').fill('Attention, Revisited')
    await form.getByLabel('Year').fill('17')
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form.getByRole('alert')).toContainText('4-digit year')
    await form.getByLabel('Year').fill('2018')
    await form.getByLabel('Venue').fill('ICLR')
    await form.getByRole('button', { name: 'Save' }).click()
    await expect(form).toBeHidden()
    await expect(page.getByText('Metadata updated')).toBeVisible()
    const patch = requests.find((r) => r.method === 'PATCH' && r.path === `/library/documents/${ATTENTION}/`)
    expect(patch?.body).toMatchObject({ extracted_title: 'Attention, Revisited', publication_year: 2018, journal: 'ICLR' })
    await expect(row(page, `doc:${ATTENTION}`)).toContainText('Attention, Revisited')
    await expect(inspector.getByRole('heading', { name: 'Attention, Revisited' })).toBeVisible()

    // A key-term chip runs a semantic search for that term.
    await inspector.getByRole('button', { name: 'positional encoding' }).click()
    await expect.poll(() => requests.some((r) => r.path === '/library/documents/semantic_search/')).toBe(true)
    await expect(page).toHaveURL(/q=positional/)

    expect(errors).toEqual([])
  })

  test('a shared paper loads its collaborators; folders and multi-selections get their own inspector', async ({ page }) => {
    const errors = collectErrors(page)
    const requests = await stubLibrary(page)
    await openLibrary(page, `/library/f/${THESIS}`)

    await page.getByRole('button', { name: 'Details for Deep Residual Learning' }).click()
    const inspector = page.getByRole('complementary', { name: 'Details inspector' })
    await expect(inspector.getByRole('list', { name: 'Collaborators' })).toContainText('Grace Hopper')
    await expect(inspector.getByRole('button', { name: 'Open PDF' })).toBeVisible()

    // Folder inspector (via the folder row's Details button)
    await page.getByRole('button', { name: 'Details for Chapters' }).click()
    await expect(inspector.getByRole('heading', { name: 'Chapters' })).toBeVisible()
    await expect(inspector).toContainText('in Thesis')
    await expect(inspector.getByRole('button', { name: 'Open folder' })).toBeVisible()
    await expect(inspector.getByRole('button', { name: 'Rename' })).toBeVisible()
    // An unshared folder doesn't fetch its shares.
    expect(requests.some((r) => r.path.startsWith('/library/folder-shares/'))).toBe(false)

    // Multi-select summary
    await page.getByRole('checkbox', { name: 'Select Chapters' }).click()
    await page.getByRole('checkbox', { name: 'Select Deep Residual Learning' }).click()
    await expect(inspector.getByRole('heading', { name: '2 items selected' })).toBeVisible()
    await expect(inspector).toContainText('1 folder · 1 paper')
    await expect(inspector).toContainText('2 MB')
    await inspector.getByRole('button', { name: 'Clear selection' }).click()
    await expect(page.getByTestId('bulk-action-bar')).toBeHidden()

    expect(errors).toEqual([])
  })

  test('on a 1024 px tablet the inspector is an overlay sheet and the sidebar stays docked', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 })
    await stubLibrary(page)
    await openLibrary(page)
    // While a modal sheet is open Radix hides the page from the accessibility tree, so check the DOM.
    const sidebar = page.locator('aside[aria-label="Library sidebar"]')
    const list = page.locator('[role="table"][aria-label="Library items"]')
    await expect(sidebar).toBeVisible()
    const listLeft = (await list.boundingBox())!.x
    await page.getByRole('button', { name: 'Details for Attention Is All You Need' }).click()
    const sheet = page.getByRole('dialog', { name: 'Item details' })
    await expect(sheet).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Resume on p. 4' })).toBeVisible()
    await expect(sidebar).toBeVisible()
    expect((await list.boundingBox())!.x).toBe(listLeft)
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(sidebar).toBeVisible()
  })

  test('the Move dialog reads folders from the index (no requests) and moves into the chosen folder', async ({ page }) => {
    const requests = await stubLibrary(page)
    await openLibrary(page)

    const before = requests.length
    await page.getByRole('button', { name: 'More actions for Attention Is All You Need' }).click()
    await page.getByRole('menuitem', { name: 'Move' }).click()
    const dlg = page.getByRole('dialog', { name: 'Move to folder' })
    await expect(dlg).toBeVisible()
    await expect(dlg.getByRole('treeitem', { name: 'Chapters' })).toBeVisible()
    // Shared folders are never destinations; the current location is marked and can't be chosen.
    await expect(dlg.getByRole('treeitem', { name: 'Lab' })).toHaveCount(0)
    await expect(dlg.getByRole('treeitem', { name: 'My Library' })).toContainText('Current')
    await expect(dlg.getByRole('button', { name: 'Move here' })).toBeDisabled()
    expect(requests.slice(before).filter((r) => !r.path.startsWith('/library/index/'))).toEqual([])

    await dlg.getByLabel('Search folders').fill('chap')
    await expect(dlg.getByRole('treeitem', { name: 'Archive' })).toHaveCount(0)
    await dlg.getByRole('treeitem', { name: 'Chapters' }).click()
    await dlg.getByRole('button', { name: 'Move here' }).click()
    await expect(dlg).toBeHidden()
    await expect.poll(() => movesIn(requests).map((r) => [r.path, r.body])).toEqual([
      [`/library/documents/${ATTENTION}/`, { folder: CHAPTERS }],
    ])
  })

  test('dragging rows onto folder rows, sidebar folders, My Library and breadcrumbs moves them', async ({ page }) => {
    const errors = collectErrors(page)
    const requests = await stubLibrary(page)
    await openLibrary(page)

    // Paper row -> folder row in the list
    await row(page, `doc:${ATTENTION}`).dragTo(row(page, `folder:${ARCHIVE}`))
    await expect.poll(() => movesIn(requests).map((r) => [r.path, r.body])).toEqual([
      [`/library/documents/${ATTENTION}/`, { folder: ARCHIVE }],
    ])

    // A folder can't be dropped onto itself: nothing is sent.
    await row(page, `folder:${ARCHIVE}`).dragTo(row(page, `folder:${ARCHIVE}`))
    // Selected rows travel together onto a sidebar folder (Chapters is revealed by auto-expand or already visible).
    await page.getByRole('checkbox', { name: 'Select Attention Is All You Need' }).click()
    await page.getByRole('checkbox', { name: 'Select Archive' }).click()
    const sidebar = page.getByRole('complementary', { name: 'Library sidebar' })
    await row(page, `doc:${ATTENTION}`).dragTo(sidebar.locator(`[role="treeitem"][data-folder-id="${THESIS}"]`))
    await expect.poll(() => movesIn(requests).length).toBe(3)
    const bulk = movesIn(requests).slice(1).map((r) => [r.path, r.body])
    expect(bulk).toEqual(
      expect.arrayContaining([
        [`/library/documents/${ATTENTION}/`, { folder: THESIS }],
        [`/library/folders/${ARCHIVE}/`, expect.objectContaining({ parent: THESIS })],
      ]),
    )

    // Inside Thesis: drag a paper to the My Library sidebar header and to the root breadcrumb.
    await openLibrary(page, `/library/f/${THESIS}`)
    await row(page, `doc:${RESNET}`).dragTo(page.getByTestId('sidebar-my-library'))
    await expect.poll(() => movesIn(requests).length).toBe(4)
    expect(movesIn(requests)[3].body).toEqual({ folder: null })

    // The stub index is unchanged, so the paper is still listed in Thesis: drop it on the root breadcrumb.
    await row(page, `doc:${RESNET}`).dragTo(
      page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[data-breadcrumb-root="library"]'),
    )
    await expect.poll(() => movesIn(requests).length).toBe(5)
    expect(movesIn(requests)[4].body).toEqual({ folder: null })

    expect(errors).toEqual([])
  })

  test('a slow move shows one toast with a live count that turns into the result', async ({ page }) => {
    await stubLibrary(page, { moveDelayMs: 900 })
    await openLibrary(page)
    await page.getByRole('checkbox', { name: 'Select Attention Is All You Need' }).click()
    await page.getByRole('checkbox', { name: 'Select Archive' }).click()
    const sidebar = page.getByRole('complementary', { name: 'Library sidebar' })
    await row(page, `doc:${ATTENTION}`).dragTo(sidebar.locator(`[role="treeitem"][data-folder-id="${THESIS}"]`))

    const toasts = page.locator('[data-sonner-toast]')
    await expect(toasts.filter({ hasText: /Moving 2 items to Thesis… 0 of 2/ })).toBeVisible()
    await expect(toasts.filter({ hasText: 'Moved 2 items to Thesis' })).toBeVisible()
    // The spinner toast became the result: no second toast, no leftover "Moving…".
    await expect(toasts).toHaveCount(1)
    await expect(toasts.filter({ hasText: 'Moving' })).toHaveCount(0)
  })

  test('a quick move skips the spinner and shows only the result', async ({ page }) => {
    const seen: string[] = []
    await stubLibrary(page)
    await openLibrary(page)
    await page.exposeFunction('ppRecordToast', (t: string) => seen.push(t))
    await page.evaluate(() => {
      new MutationObserver(() => {
        document.querySelectorAll('[data-sonner-toast]').forEach((el) => {
          ;(window as unknown as { ppRecordToast: (t: string) => void }).ppRecordToast(el.textContent ?? '')
        })
      }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })
    await row(page, `doc:${ATTENTION}`).dragTo(row(page, `folder:${ARCHIVE}`))
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Document moved to Archive' })).toBeVisible()
    expect(seen.some((t) => t.includes('Moving'))).toBe(false)
  })

  test('a drop that would unshare asks first, then repeats with confirm_unshare', async ({ page }) => {
    let refused = false
    const requests = await stubLibrary(page, {
      onMove: (r) => {
        if (!r.query.includes('confirm_unshare') && !refused) {
          refused = true
          return { status: 403, json: { requires_confirmation: true, share_count: 1, shared_users: [{ username: 'grace' }] } }
        }
        return undefined
      },
    })
    await openLibrary(page, `/library/f/${THESIS}`)
    await row(page, `doc:${RESNET}`).dragTo(row(page, `folder:${CHAPTERS}`))
    const confirm = page.getByRole('dialog', { name: 'Move and unshare document?' })
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText('grace')
    await confirm.getByRole('button', { name: 'Move and unshare' }).click()
    await expect(confirm).toBeHidden()
    await expect.poll(() => movesIn(requests).map((r) => r.query)).toEqual(['', '?confirm_unshare=true'])
  })

  test('PDFs dropped from the OS onto a sidebar folder upload into it', async ({ page }) => {
    const requests = await stubLibrary(page)
    await openLibrary(page)
    const target = page.getByRole('complementary', { name: 'Library sidebar' }).locator(`[role="treeitem"][data-folder-id="${ARCHIVE}"]`)
    const dataTransfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer()
      dt.items.add(new File(['%PDF-1.4\n%%EOF'], 'dropped.pdf', { type: 'application/pdf' }))
      return dt
    })
    await target.dispatchEvent('dragenter', { dataTransfer })
    await target.dispatchEvent('dragover', { dataTransfer })
    await expect(target).toContainText('Upload into Archive')
    await target.dispatchEvent('drop', { dataTransfer })
    await expect.poll(() => requests.filter((r) => r.method === 'POST' && r.path === '/library/documents/').length).toBe(1)
    const upload = requests.find((r) => r.method === 'POST' && r.path === '/library/documents/')!
    expect(String(upload.body)).toContain(`name="folder"\r\n\r\n${ARCHIVE}`)
  })
})
