/**
 * Mobile and accessibility polish (specs/viewer.md Phase 8):
 * - ToolOptions auto-hides on canvas pointer/touch while staying open when clicking inside
 *   ToolOptions itself, and reopens on tapping the active tool button;
 * - native Pen stroke grouping (`groupStrokesMs: 800`) keeps rapid handwriting as 1 annotation
 *   while distant/paused strokes stay separate and Undo removes a group in 1 step;
 * - delete/poll 404 race: deleting an already-deleted (404) annotation cleans up with no toast
 *   or rollback, and a stale poll overlapping a local delete never resurrects the row;
 * - phone touch targets >= 44 px, solid floating top bar (no backdrop-blur on phones), and
 *   non-overflowing sheets;
 * - keyboard-only radiogroup arrow navigation, landmarks, reduced motion, and panel error/empty
 *   recovery states (Annotations, Comments, Search, AI).
 */
import { expect, test, type Page } from '@playwright/test'
import { api, collectErrors, engineAnnotations, expectRows, firstPage, openDocument, rows, seed, storageState } from './env'

async function dragStroke(page: Page, points: [number, number][], steps = 4) {
  const { at } = await firstPage(page)
  const start = at(...points[0])
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (const p of points.slice(1)) {
    const to = at(...p)
    await page.mouse.move(to.x, to.y, { steps })
  }
  await page.mouse.up()
}

test.describe('Phase 8 polish, desktop', () => {
  test.use({ storageState: storageState('owner') })

  test('ToolOptions auto-hides on canvas gesture, stays open on option clicks, and reopens on tool tap', async ({ page }) => {
    const errors = collectErrors(page)
    await openDocument(page, seed().documents.text)

    await page.getByRole('button', { name: 'Draw (D)' }).click()
    const pen = page.getByRole('toolbar', { name: 'Pen options' })
    await expect(pen).toBeVisible()

    // Clicking inside ToolOptions keeps it open.
    await pen.getByRole('radio', { name: 'Blue' }).click()
    await expect(pen).toBeVisible()

    // Starting a pointer gesture on the PDF stage dismisses ToolOptions immediately.
    const { at } = await firstPage(page)
    const pt = at(120, 560)
    await page.mouse.move(pt.x, pt.y)
    await page.mouse.down()
    await expect(pen).toBeHidden()
    await page.mouse.up()

    // Tapping the active tool button reopens ToolOptions.
    await page.getByRole('button', { name: 'Draw (D)' }).click()
    await expect(pen).toBeVisible()
    expect(errors).toEqual([])
  })

  test('Pen groups rapid strokes into one annotation and Undo removes the group in one step', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openDocument(page, s.documents.text)

    await page.getByRole('button', { name: 'Draw (D)' }).click()
    await page.getByRole('toolbar', { name: 'Pen options' }).getByRole('radio', { name: 'Orange' }).click()

    type InkRow = { client_id: string; kind: string; color: string; ink: { points: [number, number][] }[] }
    const orangeDrawings = async () =>
      (await api<InkRow[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`)).data.filter(
        (r) => r.kind === 'ink' && r.color === '#F08C00',
      )
    const before = (await orangeDrawings()).length

    // Two strokes drawn within the 800 ms window group into a single ink annotation with 2 strokes.
    // Draw at y=360 so both strokes land squarely on the visible part of page 1 above the bottom pill.
    await dragStroke(page, [[120, 360], [160, 360]], 3)
    await dragStroke(page, [[170, 360], [210, 360]], 3)

    await expect.poll(async () => (await orangeDrawings()).length, { timeout: 6000 }).toBe(before + 1)
    const grouped = (await orangeDrawings()).pop()!
    expect(grouped.ink.length).toBe(2)

    // Undo removes the grouped word in one clean step.
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await orangeDrawings()).length).toBe(before)
    expect(errors).toEqual([])
  })

  test('deleting an annotation that returns 404 or overlaps a stale poll never resurrects a ghost', async ({ page }) => {
    const s = seed()
    await openDocument(page, s.documents.text)

    // 1. Create a highlight via the engine, wait for it to persist, then force DELETE to return 404.
    const nm404 = await page.evaluate(async () => {
      type T = { annotation: { create(p: unknown, d: unknown): Promise<{ annotation: { nm: string } }> }; pages: { ref: unknown }[] }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const q = { upperLeft: { x: 72, y: 650 }, upperRight: { x: 200, y: 650 }, lowerLeft: { x: 72, y: 662 }, lowerRight: { x: 200, y: 662 } }
      return (await t.annotation.create(t.pages[0].ref, { subtype: 'highlight', color: '#FFD54F', quadPoints: [q] })).annotation.nm
    })
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm404))
    const row404 = (await rows(page, s.documents.text)).find((r) => r.client_id === nm404)!

    // Delete directly on server first so the viewer's DELETE genuinely gets 404 (no fake network error).
    const preDel = await api(page, 'DELETE', `/library/annotations/${row404.id}/`)
    expect(preDel.status).toBe(204)

    await page.evaluate(async (nm) => {
      type A = { nm: string; ref: unknown }
      type T = { annotation: { list(): A[]; delete(ref: unknown): Promise<void> } }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const a = t.annotation.list().find((x) => x.nm === nm)
      if (!a) throw new Error('missing annotation')
      await t.annotation.delete(a.ref)
    }, nm404)

    // Removed cleanly locally, NOT rolled back into the engine, and no error toast shown.
    await expect.poll(async () => (await engineAnnotations(page)).some((a) => a.nm === nm404)).toBe(false)
    await page.waitForTimeout(300)
    await expect(page.getByText("Couldn't delete the annotation")).toHaveCount(0)

    // 2. Stale poll response overlapping a local delete must be discarded (no ghost resurrection).
    const nmRace = await page.evaluate(async () => {
      type T = { annotation: { create(p: unknown, d: unknown): Promise<{ annotation: { nm: string } }> }; pages: { ref: unknown }[] }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const q = { upperLeft: { x: 72, y: 680 }, upperRight: { x: 200, y: 680 }, lowerLeft: { x: 72, y: 692 }, lowerRight: { x: 200, y: 692 } }
      return (await t.annotation.create(t.pages[0].ref, { subtype: 'highlight', color: '#4DABF7', quadPoints: [q] })).annotation.nm
    })
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nmRace))
    const snapshotWithRow = (await api<unknown[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`)).data

    let releasePoll!: () => void
    const pollGate = new Promise<void>((resolve) => {
      releasePoll = resolve
    })
    let intercepted = false
    await page.route(`**/api/v1/library/annotations/?document_id=${s.documents.text}`, async (route) => {
      if (route.request().method() === 'GET' && !intercepted) {
        intercepted = true
        await pollGate
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(snapshotWithRow) })
        return
      }
      await route.continue()
    })

    // Start a poll, delete the annotation while the poll is in flight, then let the stale poll resolve.
    const pollPromise = page.evaluate(() => (window as unknown as { __ppTest: { poll(): Promise<void> } }).__ppTest.poll())
    await expect.poll(() => intercepted).toBe(true)

    await page.evaluate(async (nm) => {
      type A = { nm: string; ref: unknown }
      type T = { annotation: { list(): A[]; delete(ref: unknown): Promise<void> } }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const a = t.annotation.list().find((x) => x.nm === nm)
      if (a) await t.annotation.delete(a.ref)
    }, nmRace)
    await expectRows(page, s.documents.text, (r) => !r.some((x) => x.client_id === nmRace))

    releasePoll()
    await pollPromise
    await page.unroute(`**/api/v1/library/annotations/?document_id=${s.documents.text}`)

    // Still gone in both engine and local rows!
    expect((await engineAnnotations(page)).some((a) => a.nm === nmRace)).toBe(false)
    const localHas = await page.evaluate(
      (nm) => (window as unknown as { __ppTest: { rows(): { client_id: string }[] } }).__ppTest.rows().some((r) => r.client_id === nm),
      nmRace,
    )
    expect(localHas).toBe(false)
  })

  test('keyboard radiogroup navigation, landmarks, reduced motion, and panel empty/error recovery', async ({ page }) => {
    const s = seed()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openDocument(page, s.documents.reading)

    // Landmarks and toolbar semantics.
    await expect(page.getByRole('main', { name: 'Document pages' })).toBeVisible()
    await expect(page.getByRole('toolbar', { name: 'Document controls' })).toBeVisible()

    // ArrowRight inside a colour radiogroup moves focus and changes the selected colour.
    await page.keyboard.press('d')
    const pen = page.getByRole('toolbar', { name: 'Pen options' })
    const red = pen.getByRole('radio', { name: 'Red' })
    await red.focus()
    await page.keyboard.press('ArrowRight')
    const blue = pen.getByRole('radio', { name: 'Blue' })
    await expect(blue).toBeFocused()
    await expect(blue).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Escape')

    // Search zero-matches empty state and Clear search recovery.
    await page.keyboard.press('Control+f')
    const searchBox = page.getByRole('searchbox', { name: 'Search in document' })
    await searchBox.fill('no_such_term_xyz_999')
    await expect(page.getByText(/No matches for/)).toBeVisible()
    await page.getByRole('button', { name: 'Clear search' }).last().click()
    await expect(searchBox).toHaveValue('')
    // Escape leaves the empty search box so letter/Alt panel shortcuts run normally.
    await searchBox.press('Escape')

    // AI panel initial load error shows Retry and recovers when retried.
    let failAiOnce = true
    await page.route('**/api/v1/library/ai-conversations/**', async (route) => {
      if (route.request().method() === 'GET' && failAiOnce) {
        failAiOnce = false
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'AI history down' }) })
        return
      }
      await route.continue()
    })
    await page.keyboard.press('Alt+a')
    await expect(page.getByText("Couldn't load your conversation")).toBeVisible()
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText('Ask PaperPal about this paper')).toBeVisible()
    await page.unroute('**/api/v1/library/ai-conversations/**')

    // Annotations & Comments load error shows Retry and recovers on retry.
    let failAnnOnce = true
    await page.route(`**/api/v1/library/annotations/?document_id=${s.documents.text}`, async (route) => {
      if (route.request().method() === 'GET' && failAnnOnce) {
        failAnnOnce = false
        await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ detail: 'Server hiccup' }) })
        return
      }
      await route.continue()
    })
    await page.goto(`/doc/${s.documents.text}`)
    await page.keyboard.press('Alt+l')
    await expect(page.getByText("Couldn't load annotations")).toBeVisible()
    await page.keyboard.press('Alt+c')
    await expect(page.getByText("Couldn't load comments")).toBeVisible()
    await page.getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText("Couldn't load comments")).toHaveCount(0)
    await page.unroute(`**/api/v1/library/annotations/?document_id=${s.documents.text}`)
  })
})

test.describe('Phase 8 polish, phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('phone chrome uses solid top bar, >= 44 px touch targets, and auto-hides ToolOptions on canvas touch', async ({ page }) => {
    const errors = collectErrors(page)
    await openDocument(page, seed().documents.text)

    // Floating phone top bar has NO backdrop-filter blur pass.
    const topBar = page.locator('[data-topbar]')
    const backdrop = await topBar.evaluate((el) => getComputedStyle(el).backdropFilter)
    expect(backdrop === 'none' || backdrop === '').toBe(true)

    // Top bar touch targets are >= 44x44 px.
    for (const label of ['Back to library', 'Search in document', 'Workspace panels', 'More']) {
      const box = await topBar.getByRole(label === 'Back to library' ? 'link' : 'button', { name: label, exact: true }).boundingBox()
      expect(box && box.width >= 44 && box.height >= 44, `${label} >= 44x44`).toBe(true)
    }

    // Bottom bar controls are >= 44 px tall and fit without overflow.
    const highlightBtn = page.getByRole('button', { name: 'Highlight (H)' })
    const hBox = await highlightBtn.boundingBox()
    expect(hBox && hBox.height >= 44, 'Highlight button height >= 44').toBe(true)

    // ToolOptions opens on tap, hides on stage press, and reopens on active tool tap.
    await highlightBtn.tap()
    const opts = page.getByRole('toolbar', { name: 'Highlighter options' })
    await expect(opts).toBeVisible()
    const { at } = await firstPage(page)
    const pt = at(180, 520)
    await page.touchscreen.tap(pt.x, pt.y)
    await expect(opts).toBeHidden()
    await highlightBtn.tap()
    await expect(opts).toBeVisible()

    // Phone workspace sheet tabs & close button are >= 44 px tall and don't overflow horizontally.
    await topBar.getByRole('button', { name: 'Workspace panels' }).tap()
    const sheet = page.getByRole('region', { name: 'Side panel' })
    await expect(sheet).toBeVisible()
    const closeBox = await sheet.getByRole('button', { name: 'Close panel' }).boundingBox()
    expect(closeBox && closeBox.width >= 44 && closeBox.height >= 44, 'Close panel >= 44x44').toBe(true)
    for (const tabName of ['AI', 'Notes', 'Annotations', 'Comments']) {
      const tBox = await sheet.getByRole('tab', { name: tabName }).boundingBox()
      expect(tBox && tBox.height >= 44, `${tabName} tab height >= 44`).toBe(true)
    }
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(errors).toEqual([])
  })
})

type VisiblePageTransform = {
  deviceWidth: number
  deviceHeight: number
  contentWidth: number
  contentHeight: number
  zoom: number
}

function readFirstPageTransform(page: Page): Promise<VisiblePageTransform | null> {
  return page.evaluate(() => {
    type S = { listVisiblePages(): { transform: VisiblePageTransform }[] }
    const vp = (window as unknown as { __ppTest?: { stage?: S } }).__ppTest?.stage?.listVisiblePages()?.[0]
    if (!vp) return null
    const { deviceWidth, deviceHeight, contentWidth, contentHeight, zoom } = vp.transform
    return { deviceWidth, deviceHeight, contentWidth, contentHeight, zoom }
  })
}

test.describe('Mobile render DPR cap, 3x phone', () => {
  test.use({
    storageState: storageState('owner'),
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    hasTouch: true,
    isMobile: true,
  })

  test('caps stage render DPR at 2x at rest and zoomed while preserving CSS layout and selection coordinates', async ({ page }) => {
    const errors = collectErrors(page)
    const docId = seed().documents.text
    await openDocument(page, docId)
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(page.locator('img[src^="blob:"]').first()).toBeVisible()

    const env = await page.evaluate(() => ({
      dpr: window.devicePixelRatio,
      coarse: window.matchMedia('(pointer: coarse)').matches,
    }))
    expect(env.dpr).toBe(3)
    expect(env.coarse).toBe(true)

    // Stage DPR cap applies after <Stage>'s layout effect: deviceWidth matches 2x contentWidth, not 3x.
    await expect
      .poll(async () => {
        const t = await readFirstPageTransform(page)
        return t ? Math.abs(t.deviceWidth - Math.round(t.contentWidth * 2)) : 999
      })
      .toBeLessThanOrEqual(1)

    const initial = (await readFirstPageTransform(page))!
    expect(initial.contentWidth).toBeGreaterThan(300)
    expect(Math.abs(initial.deviceWidth - Math.round(initial.contentWidth * 2))).toBeLessThanOrEqual(1)
    expect(initial.deviceWidth).toBeLessThan(Math.round(initial.contentWidth * 2.5))

    // Rendered DOM page width matches CSS contentWidth (unaffected by the DPR cap).
    const imgBox = await page.locator('img[src^="blob:"]').first().boundingBox()
    expect(imgBox).not.toBeNull()
    expect(Math.abs(imgBox!.width - initial.contentWidth)).toBeLessThanOrEqual(2)

    // Zooming in to 2x still caps deviceWidth at 2x of the zoomed CSS width (not 3x).
    await page.evaluate(() => {
      const s = (window as unknown as { __ppTest: { stage: { zoomTo(z: number): void } } }).__ppTest.stage
      s.zoomTo(2)
    })
    await expect
      .poll(async () => (await readFirstPageTransform(page))?.zoom ?? 0)
      .toBeGreaterThan(1.8)
    const zoomed = (await readFirstPageTransform(page))!
    expect(zoomed.contentWidth).toBeGreaterThan(initial.contentWidth * 1.5)
    expect(Math.abs(zoomed.deviceWidth - Math.round(zoomed.contentWidth * 2))).toBeLessThanOrEqual(1)

    // Selection and highlight creation remain accurate under capped DPR.
    const selectedText = await page.evaluate(async () => {
      type T = {
        pages: { ref: unknown }[]
        selection: { select(input: { page: unknown; start: number; count: number }): void; readText(): Promise<string> }
      }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      t.selection.select({ page: t.pages[0].ref, start: 0, count: 24 })
      return (await t.selection.readText()).trim()
    })
    expect(selectedText.length).toBeGreaterThan(5)
    const beforeIds = new Set((await rows(page, docId)).map((r) => r.client_id))
    const bar = page.getByTestId('touch-selection-bar')
    await expect(bar).toBeVisible()
    await bar.getByRole('button', { name: 'Highlight yellow', exact: true }).tap()
    await expectRows(page, docId, (rs) => rs.some((r) => !beforeIds.has(r.client_id) && r.kind === 'highlight' && r.color === '#FFD54F'))

    type HighlightRow = { client_id: string; kind: string; rects?: [number, number, number, number][] }
    const created = (await api<HighlightRow[]>(page, 'GET', `/library/annotations/?document_id=${docId}`)).data.find(
      (r) => !beforeIds.has(r.client_id) && r.kind === 'highlight',
    )
    expect(created?.rects?.length ?? 0).toBeGreaterThan(0)
    for (const [x, y, width, height] of created!.rects!) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(width).toBeGreaterThan(0)
      expect(height).toBeGreaterThan(0)
    }

    // Restore automatic zoom in both the stage and saved reading state so sibling specs start at 100%.
    await page.evaluate(() => {
      const s = (window as unknown as { __ppTest: { stage: { zoomTo(z: { mode: string }): void } } }).__ppTest.stage
      s.zoomTo({ mode: 'automatic' })
    })
    await api(page, 'PUT', `/library/documents/${docId}/reading-state/`, {
      page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0,
    })
    expect(errors).toEqual([])
  })
})

test.describe('Mobile render DPR cap, 3x desktop', () => {
  test.use({
    storageState: storageState('owner'),
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 3,
    hasTouch: false,
    isMobile: false,
  })

  test('passes 3x DPR through uncapped on fine-pointer desktop devices', async ({ page }) => {
    const errors = collectErrors(page)
    await openDocument(page, seed().documents.text)
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(page.locator('img[src^="blob:"]').first()).toBeVisible()

    const env = await page.evaluate(() => ({
      dpr: window.devicePixelRatio,
      coarse: window.matchMedia('(pointer: coarse)').matches,
    }))
    expect(env.dpr).toBe(3)
    expect(env.coarse).toBe(false)

    await expect
      .poll(async () => {
        const t = await readFirstPageTransform(page)
        return t ? Math.abs(t.deviceWidth - Math.round(t.contentWidth * 3)) : 999
      })
      .toBeLessThanOrEqual(1)

    const t = (await readFirstPageTransform(page))!
    expect(Math.abs(t.deviceWidth - Math.round(t.contentWidth * 3))).toBeLessThanOrEqual(1)
    expect(errors).toEqual([])
  })
})
