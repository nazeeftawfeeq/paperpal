/**
 * The viewer against the real API: loading, saving, undo/redo, the tools (drawing,
 * highlighting, erasing), roles and PDF JavaScript. Most checks go through the engine
 * (`window.__ppTest`, development only) and the API, not through toolbar buttons, so they
 * survive changes to the viewer's interface. The tool tests drag a real mouse over the page,
 * since how a gesture behaves is what they check.
 */
import { expect, test, type Page } from '@playwright/test'
import {
  activateTool,
  api,
  collectErrors,
  engineAnnotations,
  engineState,
  expectRows,
  darkPixels,
  firstPage,
  MARKER_COLOR,
  markerShift,
  openDocument,
  rows,
  seed,
  storageState,
} from './env'

/** Make a highlight on the first page the way a tool would (a local change). `y` is its top, in points. */
function createHighlight(page: Page, color = '#FFD54F', y = 600): Promise<string> {
  return page.evaluate(
    async ({ color, y }) => {
      type T = { annotation: { create(page: unknown, draft: unknown): Promise<{ annotation: { nm: string } }> }; pages: { ref: unknown }[] }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const q = { upperLeft: { x: 72, y }, upperRight: { x: 250, y }, lowerLeft: { x: 72, y: y + 12 }, lowerRight: { x: 250, y: y + 12 } }
      const { annotation } = await t.annotation.create(t.pages[0].ref, { subtype: 'highlight', color, quadPoints: [q] })
      return annotation.nm
    },
    { color, y },
  )
}

/** Make a one-stroke drawing on the first page the way the pen would. */
function createInk(page: Page, points: [number, number][]): Promise<string> {
  return page.evaluate(async (points) => {
    type T = { annotation: { create(page: unknown, draft: unknown): Promise<{ annotation: { nm: string } }> }; pages: { ref: unknown }[] }
    const t = (window as unknown as { __ppTest: T }).__ppTest
    const inkList = [points.map(([x, y]) => ({ x, y }))]
    const { annotation } = await t.annotation.create(t.pages[0].ref, { subtype: 'ink', inkList, strokeWidth: 2, color: '#E03131' })
    return annotation.nm
  }, points)
}

/** Press, move in steps through the page-space points, and release. */
async function drag(page: Page, points: [number, number][], beforeRelease?: () => Promise<void>, steps = 6) {
  const { at } = await firstPage(page)
  const start = at(...points[0])
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  for (const p of points.slice(1)) {
    const to = at(...p)
    await page.mouse.move(to.x, to.y, { steps })
  }
  if (beforeRelease) await beforeRelease()
  await page.mouse.up()
}

function engineCall(page: Page, nm: string, call: 'recolor' | 'delete', color?: string) {
  return page.evaluate(
    async ({ nm, call, color }) => {
      type A = { nm: string; ref: unknown }
      type T = { annotation: { list(): A[]; update(ref: unknown, patch: unknown): Promise<void>; delete(ref: unknown): Promise<void> } }
      const t = (window as unknown as { __ppTest: T }).__ppTest
      const a = t.annotation.list().find((x) => x.nm === nm)
      if (!a) throw new Error(`no annotation ${nm}`)
      if (call === 'recolor') await t.annotation.update(a.ref, { color })
      else await t.annotation.delete(a.ref)
    },
    { nm, call, color },
  )
}

test.describe('as the owner', () => {
  test.use({ storageState: storageState('owner') })

  test('opens the document and loads stored annotations with their authors', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openDocument(page, s.documents.text)
    await expect(page.locator('img[src^="blob:"]').first()).toBeVisible()
    const seeded = (await engineAnnotations(page)).find((a) => a.nm === s.annotations.commenter_highlight)
    expect(seeded).toMatchObject({ subtype: 'highlight', userId: String(s.userIds.commenter), locked: true })
    expect(errors).toEqual([])
  })

  test('saves, changes and deletes a highlight through the API', async ({ page }) => {
    const s = seed()
    await openDocument(page, s.documents.text)
    const nm = await createHighlight(page)
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm && x.kind === 'highlight'))
    await engineCall(page, nm, 'recolor', '#4DABF7')
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm && x.color === '#4DABF7'))
    await engineCall(page, nm, 'delete')
    await expectRows(page, s.documents.text, (r) => !r.some((x) => x.client_id === nm))
  })

  test('undo and redo keep the API in step', async ({ page }) => {
    const s = seed()
    await openDocument(page, s.documents.text)
    const hasHistory = await page.evaluate(() => !!(window as unknown as { __ppTest: { history: unknown } }).__ppTest.history)
    test.skip(!hasHistory, 'this viewer has no undo history')
    const history = (step: 'undo' | 'redo') =>
      page.evaluate((step) => (window as unknown as { __ppTest: { history: Record<string, () => void> } }).__ppTest.history[step](), step)

    const nm = await createHighlight(page)
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm))
    await history('undo')
    await expectRows(page, s.documents.text, (r) => !r.some((x) => x.client_id === nm))
    await history('redo')
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm))

    await engineCall(page, nm, 'recolor', '#51CF66')
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm && x.color === '#51CF66'))
    await history('undo')
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm && x.color === '#FFD54F'))

    await engineCall(page, nm, 'delete')
    await expectRows(page, s.documents.text, (r) => !r.some((x) => x.client_id === nm))
    await history('undo')
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm))
  })

  test("sees another user's change within one poll", async ({ page, browser }) => {
    const s = seed()
    await openDocument(page, s.documents.text)
    const commenter = await browser.newPage({ storageState: storageState('commenter') })
    await commenter.goto('/library')
    const clientId = crypto.randomUUID()
    const made = await api(commenter, 'POST', '/library/annotations/', {
      client_id: clientId,
      document: s.documents.text,
      kind: 'highlight',
      page_index: 1,
      rects: [[72, 100, 200, 112]],
      ink: [],
      text: '',
      comment: '',
      color: '#B197FC',
    })
    expect(made.status).toBe(201)
    await expect.poll(async () => (await engineAnnotations(page)).some((a) => a.nm === clientId), { timeout: 25_000 }).toBe(true)
    await commenter.close()
  })
})

test.describe('the tools, as the owner', () => {
  test.use({ storageState: storageState('owner') })

  // Both the live stroke and the committed ink annotation render through the same `<InkLayer />`
  // midpoint SVG path, so neither smooth curves nor sharp zigzag corners shift when the pen lifts.
  test('a drawing stays where it was drawn, is saved at once and leaves the pen on', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openDocument(page, s.documents.text)
    await page.evaluate((color) => {
      const t = (window as unknown as { __ppTest: { annotation: { tools: { updateDefaults(id: string, d: unknown): void } } } }).__ppTest
      t.annotation.tools.updateDefaults('ink', { color, strokeWidth: 2 })
    }, MARKER_COLOR)
    await activateTool(page, 'ink')
    const { clip } = await firstPage(page)
    const area = clip(100, 420, 330, 530)
    const drawings = async () => (await rows(page, s.documents.text)).filter((x) => x.kind === 'ink' && x.color === MARKER_COLOR).length
    const before = await drawings()
    const wave = Array.from({ length: 60 }, (_, i) => [120 + i * 3, 475 + 25 * Math.sin(i / 6)] as [number, number])
    let live = Buffer.alloc(0)
    await drag(page, wave, async () => {
      live = await page.screenshot({ clip: area })
    }, 1)
    await expect.poll(drawings).toBe(before + 1)
    await page.waitForTimeout(400)
    const shift = await markerShift(page, live, await page.screenshot({ clip: area }))
    expect(shift.pixels).toBeGreaterThan(500)
    expect(shift.p95).toBe(0)
    expect(shift.max).toBe(0)
    expect(await engineState(page)).toMatchObject({ selectedAnnotations: 0, tool: 'ink' })

    // A sharp zigzag corner also stays pixel-identical on pen-up (no Schneider corner rounding).
    const cornerArea = clip(100, 330, 330, 415)
    const zigzag: [number, number][] = [[120, 395], [150, 345], [180, 395], [210, 345], [240, 395]]
    let liveCorner = Buffer.alloc(0)
    await drag(page, zigzag, async () => {
      liveCorner = await page.screenshot({ clip: cornerArea })
    }, 2)
    await expect.poll(drawings).toBe(before + 2)
    await page.waitForTimeout(400)
    const cornerShift = await markerShift(page, liveCorner, await page.screenshot({ clip: cornerArea }))
    expect(cornerShift.pixels).toBeGreaterThan(150)
    expect(cornerShift.p95).toBe(0)
    expect(cornerShift.max).toBe(0)

    // A stroke that starts on the drawing draws too, rather than grabbing the drawing.
    await drag(page, [wave[10], [wave[10][0] + 40, wave[10][1] + 20]])
    await expect.poll(drawings).toBe(before + 3)
    expect(await engineState(page)).toMatchObject({ selectedAnnotations: 0, tool: 'ink' })
    expect(errors).toEqual([])
  })

  test('dragging pen or freehand highlighter outside the page clips cleanly to the paper edge', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openDocument(page, s.documents.text)
    const pageSize = await page.evaluate(
      () => (window as unknown as { __ppTest: { pages: { size: { width: number; height: number } }[] } }).__ppTest.pages[0].size,
    )
    const inkColor = '#1C7ED6'
    await page.evaluate((color) => {
      const t = (window as unknown as { __ppTest: { annotation: { tools: { updateDefaults(id: string, d: unknown): void } } } }).__ppTest
      t.annotation.tools.updateDefaults('ink', { color, strokeWidth: 2 })
    }, inkColor)
    await activateTool(page, 'ink')

    type InkRow = { client_id: string; kind: string; color: string; ink: { points: [number, number][] }[] }
    const blueDrawings = async () =>
      (await api<InkRow[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`)).data.filter(
        (r) => r.kind === 'ink' && r.color === inkColor,
      )
    const before = (await blueDrawings()).length

    // Start inside page 1, drag out into the dark left margin, re-enter, drag out past the right
    // margin, and re-enter — like scribbling off the paper edges and back on.
    await drag(
      page,
      [
        [100, 440],
        [-80, 460],
        [-80, 500],
        [200, 500],
        [pageSize.width + 80, 520],
        [pageSize.width + 80, 560],
        [400, 560],
      ],
      undefined,
      4,
    )

    await expect.poll(async () => (await blueDrawings()).length, { timeout: 6000 }).toBe(before + 1)
    const saved = (await blueDrawings()).pop()!
    // Exited left & re-entered, then exited right & re-entered → 3 clean sub-strokes in 1 annotation.
    expect(saved.ink.length).toBe(3)
    for (const stroke of saved.ink) {
      for (const [x, y] of stroke.points) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(pageSize.width)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(pageSize.height)
      }
    }
    // First sub-stroke stops cleanly on the left edge (x=0); second enters at x=0 and exits at x=width.
    expect(saved.ink[0].points[saved.ink[0].points.length - 1][0]).toBeCloseTo(0, 1)
    expect(saved.ink[1].points[0][0]).toBeCloseTo(0, 1)
    expect(saved.ink[1].points[saved.ink[1].points.length - 1][0]).toBeCloseTo(pageSize.width, 1)

    // Ink SVG clips stroke caps flush to the page box.
    const overflow = await page.getByTestId('pp-ink-normal').first().evaluate((el) => getComputedStyle(el).overflow)
    expect(overflow).toBe('hidden')

    // One undo removes the entire multi-segment clipped drawing in a single step.
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await blueDrawings()).length).toBe(before)

    // Freehand highlighter dragged past the right edge also stays strictly within page bounds.
    const markers = async () =>
      (await api<InkRow[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`)).data.filter(
        (r) => r.kind === 'ink_highlight',
      )
    const beforeMarkers = (await markers()).length
    await activateTool(page, 'ink-highlight')
    await drag(page, [[480, 430], [pageSize.width + 90, 430]], undefined, 4)
    await expect.poll(async () => (await markers()).length, { timeout: 6000 }).toBe(beforeMarkers + 1)
    const savedMarker = (await markers()).pop()!
    for (const stroke of savedMarker.ink) {
      for (const [x, y] of stroke.points) {
        expect(x).toBeGreaterThanOrEqual(0)
        expect(x).toBeLessThanOrEqual(pageSize.width)
        expect(y).toBeGreaterThanOrEqual(0)
        expect(y).toBeLessThanOrEqual(pageSize.height)
      }
    }
    expect(errors).toEqual([])
  })

  test('text stays readable under a highlight being dragged and under a selection', async ({ page }) => {
    const s = seed()
    await openDocument(page, s.documents.text)
    const { clip } = await firstPage(page)
    // Line 8 (baseline 212 pt) for the highlight tool, line 10 (baseline 244 pt) for a selection.
    const line8 = clip(70, 202, 300, 216)
    const line10 = clip(70, 234, 300, 248)
    const plain8 = await darkPixels(page, await page.screenshot({ clip: line8 }))
    const plain10 = await darkPixels(page, await page.screenshot({ clip: line10 }))

    // Highlights of line 8 ("8. token retrieval attention transformer …"), by their stored quote.
    const highlights = async () =>
      (await rows(page, s.documents.text)).filter((x) => x.kind === 'highlight' && /attention transformer/.test(x.text)).length
    const before = await highlights()
    await activateTool(page, 'highlight')
    let dragging8 = plain8
    await drag(page, [[74, 209], [298, 209]], async () => {
      dragging8 = await darkPixels(page, await page.screenshot({ clip: line8 }))
    })
    expect(dragging8).toBeGreaterThan(plain8 * 0.85)
    await expect.poll(highlights).toBe(before + 1)
    expect(await engineState(page)).toMatchObject({ selectedAnnotations: 0, textSelected: false, tool: 'highlight' })

    // A drag that starts on a highlight highlights too, rather than selecting it.
    await drag(page, [[150, 209], [298, 209]])
    await expect.poll(highlights).toBe(before + 2)
    expect(await engineState(page)).toMatchObject({ selectedAnnotations: 0, textSelected: false, tool: 'highlight' })

    await activateTool(page, 'pointer')
    let dragging10 = plain10
    await drag(page, [[74, 241], [298, 241]], async () => {
      dragging10 = await darkPixels(page, await page.screenshot({ clip: line10 }))
    })
    expect(dragging10).toBeGreaterThan(plain10 * 0.85)
    const selected = await darkPixels(page, await page.screenshot({ clip: line10 }))
    expect(selected).toBeGreaterThan(plain10 * 0.85)
    expect((await engineState(page)).textSelected).toBe(true)
  })

  test('the eraser removes what it is dragged across, selects no text, and undo brings it back', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openDocument(page, s.documents.text)
    const ink = await createInk(page, [[110, 330], [260, 336]])
    const highlight = await createHighlight(page, '#4DABF7', 360)
    const both = [ink, highlight]
    await expectRows(page, s.documents.text, (r) => both.every((nm) => r.some((x) => x.client_id === nm)))

    await page.keyboard.press('e')
    expect((await engineState(page)).tool).toBe('eraser')
    // One fast move: the path crosses the stroke between two pointer samples.
    await drag(page, [[180, 315], [185, 390]], undefined, 1)
    await expectRows(page, s.documents.text, (r) => !both.some((nm) => r.some((x) => x.client_id === nm)))
    expect(await engineState(page)).toMatchObject({ selectedAnnotations: 0, textSelected: false, tool: 'eraser' })

    await page.keyboard.press('Control+z')
    await page.keyboard.press('Control+z')
    await expectRows(page, s.documents.text, (r) => both.every((nm) => r.some((x) => x.client_id === nm)))
    await page.keyboard.press('Control+Shift+z')
    await expectRows(page, s.documents.text, (r) => r.filter((x) => both.includes(x.client_id)).length === 1)
    expect(errors).toEqual([])
  })

  test('the freehand highlighter keeps text readable while drawing and after a reload', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openDocument(page, s.documents.text)
    // Line 20 (baseline 404 pt).
    const lineOf = async () => (await firstPage(page)).clip(70, 394, 300, 408)
    const plain = await darkPixels(page, await page.screenshot({ clip: await lineOf() }))
    const pens = async () => (await rows(page, s.documents.text)).filter((x) => x.kind === 'ink_highlight').length
    const before = await pens()

    await activateTool(page, 'ink-highlight')
    let drawing = plain
    await drag(page, [[74, 401], [298, 401]], async () => {
      drawing = await darkPixels(page, await page.screenshot({ clip: await lineOf() }))
    })
    expect(drawing).toBeGreaterThan(plain * 0.85)
    await expect.poll(pens).toBe(before + 1)
    const saved = (await rows(page, s.documents.text)).filter((x) => x.kind === 'ink_highlight').pop()
    expect(saved).toMatchObject({ text: '', color: '#FFD54F' })
    expect(await engineState(page)).toMatchObject({ selectedAnnotations: 0, tool: 'ink-highlight' })

    await openDocument(page, s.documents.text)
    await page.waitForTimeout(500)
    expect(await darkPixels(page, await page.screenshot({ clip: await lineOf() }))).toBeGreaterThan(plain * 0.85)
    const reloaded = await page.evaluate(() => {
      type A = { subtype: string; intent?: string; blendMode?: string }
      return (window as unknown as { __ppTest: { annotation: { list(): A[] } } }).__ppTest.annotation
        .list()
        .filter((a) => a.intent === 'ink-highlight')
        .map((a) => a.blendMode)
    })
    expect(reloaded.length).toBeGreaterThan(0)
    expect(reloaded.every((b) => b === 'multiply')).toBe(true)
    expect(errors).toEqual([])
  })

  test('the options row sets colours and widths, and the highlighter remembers its mode', async ({ page }) => {
    const s = seed()
    await openDocument(page, s.documents.text)
    const defaults = (id: string) =>
      page.evaluate((id) => {
        type T = { annotation: { tools: { getDefaults(id: string): { color?: string; strokeWidth?: number } } } }
        const d = (window as unknown as { __ppTest: T }).__ppTest.annotation.tools.getDefaults(id)
        return { color: d.color?.toUpperCase(), strokeWidth: d.strokeWidth }
      }, id)

    await page.getByRole('button', { name: 'Draw (D)' }).click()
    const pen = page.getByRole('toolbar', { name: 'Pen options' })
    await expect(pen).toBeVisible()
    await pen.getByRole('radio', { name: 'Blue' }).click()
    await pen.getByRole('radio', { name: '4 pt', exact: true }).click()
    expect(await defaults('ink')).toEqual({ color: '#1C7ED6', strokeWidth: 4 })
    // A tap on the active tool hides its options, and another shows them again.
    await page.getByRole('button', { name: 'Draw (D)' }).click()
    await expect(pen).toBeHidden()
    expect((await engineState(page)).tool).toBe('ink')
    await page.getByRole('button', { name: 'Draw (D)' }).click()
    await expect(pen).toBeVisible()

    await page.getByRole('button', { name: 'Highlight (H)' }).click()
    const marker = page.getByRole('toolbar', { name: 'Highlighter options' })
    await marker.getByRole('radio', { name: 'Green' }).click()
    await marker.getByRole('radio', { name: 'Freehand' }).click()
    expect((await engineState(page)).tool).toBe('ink-highlight')
    await marker.getByRole('radio', { name: '18 pt' }).click()
    // One colour for both modes.
    expect(await defaults('highlight')).toMatchObject({ color: '#51CF66' })
    expect(await defaults('ink-highlight')).toEqual({ color: '#51CF66', strokeWidth: 18 })
    await page.keyboard.press('Escape')
    await page.keyboard.press('h')
    expect((await engineState(page)).tool).toBe('ink-highlight')
    await marker.getByRole('radio', { name: 'Text' }).click()
    expect((await engineState(page)).tool).toBe('highlight')
  })
})

test.describe('as a commenter', () => {
  test.use({ storageState: storageState('commenter') })

  test("can change their own annotations but not the owner's", async ({ page, browser }) => {
    const s = seed()
    const owner = await browser.newPage({ storageState: storageState('owner') })
    await owner.goto('/library')
    const ownersId = crypto.randomUUID()
    await api(owner, 'POST', '/library/annotations/', {
      client_id: ownersId, document: s.documents.text, kind: 'highlight', page_index: 0,
      rects: [[72, 300, 200, 312]], ink: [], text: '', comment: '', color: '#FFD54F',
    })
    await owner.close()

    await openDocument(page, s.documents.text)
    const all = await engineAnnotations(page)
    expect(all.find((a) => a.nm === ownersId)).toMatchObject({ locked: true, userId: String(s.userIds.owner) })
    expect(all.find((a) => a.nm === s.annotations.commenter_highlight)).toMatchObject({ locked: false })
    const mine = (await rows(page, s.documents.text)).find((r) => r.client_id === s.annotations.commenter_highlight)
    expect(mine?.user.username).toBe(s.users.commenter)
  })
})

test.describe('the eraser, as a commenter', () => {
  test.use({ storageState: storageState('commenter') })

  test("removes the commenter's own drawing but leaves the owner's highlight", async ({ page, browser }) => {
    const s = seed()
    const owner = await browser.newPage({ storageState: storageState('owner') })
    await owner.goto('/library')
    const ownersId = crypto.randomUUID()
    await api(owner, 'POST', '/library/annotations/', {
      client_id: ownersId, document: s.documents.text, kind: 'highlight', page_index: 0,
      rects: [[100, 420, 250, 432]], ink: [], text: '', comment: '', color: '#FFD54F',
    })
    await owner.close()

    await openDocument(page, s.documents.text)
    const mine = await createInk(page, [[120, 410], [240, 440]])
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === mine))
    await activateTool(page, 'eraser')
    await drag(page, [[90, 426], [260, 426]])
    await expectRows(page, s.documents.text, (r) => !r.some((x) => x.client_id === mine))
    expect((await rows(page, s.documents.text)).some((x) => x.client_id === ownersId)).toBe(true)
    expect((await engineAnnotations(page)).some((a) => a.nm === ownersId)).toBe(true)
  })
})

test.describe('as a viewer', () => {
  test.use({ storageState: storageState('viewer') })

  test('everything is read-only and the API refuses writes', async ({ page }) => {
    const s = seed()
    await openDocument(page, s.documents.text)
    expect((await engineAnnotations(page)).every((a) => a.locked)).toBe(true)
    const refused = await api(page, 'POST', '/library/annotations/', {
      client_id: crypto.randomUUID(), document: s.documents.text, kind: 'highlight', page_index: 0,
      rects: [[72, 300, 200, 312]], ink: [], text: '', comment: '', color: '#FFD54F',
    })
    expect(refused.status).toBe(403)
  })
})

test.describe('PDF JavaScript', () => {
  test.use({ storageState: storageState('owner') })

  test('never runs, on open or from a link', async ({ page }) => {
    const s = seed()
    const dialogs: string[] = []
    page.on('dialog', (d) => {
      dialogs.push(d.message())
      void d.dismiss()
    })
    const scripts: string[] = []
    page.on('request', (r) => /quickjs|core-js-sandbox/i.test(r.url()) && scripts.push(r.url()))
    await openDocument(page, s.documents.js_payload)
    const title = await page.title()
    // The JavaScript link covers the area of the first lines of text on the page.
    const pageImage = page.locator('img[src^="blob:"]').first()
    const box = await pageImage.boundingBox()
    if (box) await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.22)
    await page.waitForTimeout(1500)
    expect(dialogs).toEqual([])
    expect(await page.title()).toBe(title)
    expect(scripts).toEqual([])
  })
})

test.describe('on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the viewer opens without errors', async ({ page }) => {
    const errors = collectErrors(page)
    await openDocument(page, seed().documents.text)
    await expect(page.locator('img[src^="blob:"]').first()).toBeVisible()
    expect(errors).toEqual([])
  })

  test('the tool options fit on screen, so colours can be changed', async ({ page }) => {
    await openDocument(page, seed().documents.text)
    await page.getByRole('button', { name: 'Highlight (H)' }).tap()
    const row = page.getByRole('toolbar', { name: 'Highlighter options' })
    await row.getByRole('radio', { name: 'Freehand' }).tap()
    for (const name of ['Yellow', 'Purple', '8 pt', '24 pt']) {
      const box = await row.getByRole('radio', { name, exact: true }).boundingBox()
      expect(box && box.x >= 0 && box.x + box.width <= 390, `${name} is on screen`).toBe(true)
    }
    await row.getByRole('radio', { name: 'Purple' }).tap()
    const color = await page.evaluate(() => {
      type T = { annotation: { tools: { getDefaults(id: string): { color?: string } } } }
      return (window as unknown as { __ppTest: T }).__ppTest.annotation.tools.getDefaults('ink-highlight').color
    })
    expect(color?.toUpperCase()).toBe('#B197FC')
  })
})
