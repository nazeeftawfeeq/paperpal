/**
 * The full annotation toolset (specs/viewer.md Phase 3): underline, strike-through and squiggle
 * from the bar over selected text; the area tool; text boxes; an annotation's card (its kind,
 * colour meaning, tags, Delete); colour meanings; the eraser's "part" mode; the grouped tool
 * pill and the phone's Add menu. Everything here happens on page 2 of the seeded text document,
 * so it stays clear of what viewer.spec.ts draws and measures on page 1.
 */
import { expect, test, type Page } from '@playwright/test'
import { api, apiAs, collectErrors, engineState, expectRows, openDocument, rows, seed, storageState, type Role } from './env'

/** Baseline of numbered line n on a page of the text document, in points from the top. */
const baseline = (n: number) => 100 + 16 * (n - 1)

/** Open the text document at the top of page 2, once the saved position is applied. */
async function openPage2(page: Page, role: Role = 'owner') {
  const { status } = await apiAs(role, 'PUT', `/library/documents/${seed().documents.text}/reading-state/`, {
    page_index: 1, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'custom', rotation: 0,
  })
  expect(status).toBe(200)
  await openDocument(page, seed().documents.text)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

/**
 * Screen coordinates of a page-space point on page 2: the page picture whose top is near the
 * top of the view (the widest such picture, so a thumbnail in the left rail never counts).
 */
async function page2(page: Page) {
  const find = () =>
    page.locator('img[src^="blob:"]').evaluateAll((imgs) => {
      const boxes = imgs.map((i) => i.getBoundingClientRect()).filter((b) => b.top > -40 && b.top < 200 && b.width > 300)
      boxes.sort((a, b) => b.width - a.width)
      return boxes[0] ? { x: boxes[0].left, y: boxes[0].top, width: boxes[0].width, height: boxes[0].height } : null
    })
  await expect.poll(async () => !!(await find())).toBe(true)
  const box = await find()
  if (!box) throw new Error('page 2 is not at the top of the view')
  const size = await page.evaluate(() => (window as unknown as { __ppTest: { pages: { size: { width: number } }[] } }).__ppTest.pages[1].size)
  const scale = box.width / size.width
  const found = box
  return (x: number, y: number) => ({ x: found.x + x * scale, y: found.y + y * scale })
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps })
  await page.mouse.up()
}

/** Select the text of line n on page 2 with the Select tool, so the bar over it shows. */
async function selectLine(page: Page, n: number, toX = 300) {
  const at = await page2(page)
  await drag(page, at(74, baseline(n) - 3), at(toX, baseline(n) - 3))
  const bar = page.getByRole('toolbar', { name: 'Selected text' })
  await expect(bar).toBeVisible()
  return bar
}

/** Make an annotation on page 2 through the engine, the way a tool would; returns its name. */
function create(page: Page, draft: Record<string, unknown>): Promise<string> {
  return page.evaluate(async (draft) => {
    type T = { annotation: { create(p: unknown, d: unknown): Promise<{ annotation: { nm: string } }> }; pages: { ref: unknown }[] }
    const t = (window as unknown as { __ppTest: T }).__ppTest
    return (await t.annotation.create(t.pages[1].ref, draft)).annotation.nm
  }, draft)
}

function select(page: Page, nm: string) {
  return page.evaluate((nm) => {
    type A = { nm: string; ref: unknown }
    type T = { annotation: { list(): A[]; selection: { select(refs: unknown[]): void } } }
    const t = (window as unknown as { __ppTest: T }).__ppTest
    const a = t.annotation.list().find((x) => x.nm === nm)
    if (!a) throw new Error(`no annotation ${nm}`)
    t.annotation.selection.select([a.ref])
  }, nm)
}

const quad = (x0: number, y0: number, x1: number, y1: number) => ({
  upperLeft: { x: x0, y: y0 }, upperRight: { x: x1, y: y0 }, lowerLeft: { x: x0, y: y1 }, lowerRight: { x: x1, y: y1 },
})

// These tests leave the text document open at page 2; the other specs expect it to open at page 1.
test.afterAll(async () => {
  const start = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }
  // After the viewer's own last save, which goes out as the page closes.
  await new Promise((r) => setTimeout(r, 1000))
  for (const role of ['owner', 'viewer'] as const) await apiAs(role, 'PUT', `/library/documents/${seed().documents.text}/reading-state/`, start)
})

test.describe('the annotation tools, as the owner', () => {
  test.use({ storageState: storageState('owner') })

  test('the bar over selected text underlines, strikes and squiggles, keeping the quote', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openPage2(page)
    const made: Record<string, string> = {}
    for (const [line, name, kind] of [[5, 'Underline', 'underline'], [6, 'Strike through', 'strikeout'], [7, 'Squiggly underline', 'squiggly']] as const) {
      const before = new Set((await rows(page, s.documents.text)).map((r) => r.client_id))
      const bar = await selectLine(page, line)
      await bar.getByRole('button', { name, exact: true }).click()
      await expectRows(page, s.documents.text, (r) => r.some((x) => !before.has(x.client_id) && x.kind === kind))
      const row = (await rows(page, s.documents.text)).find((x) => !before.has(x.client_id) && x.kind === kind)!
      expect(row.text).toMatch(new RegExp(`^${line}\\. `))
      made[kind] = row.client_id
    }
    // They come back as themselves after a reload.
    await openPage2(page)
    const subtypes = await page.evaluate(
      (ids) => (window as unknown as { __ppTest: { annotation: { list(): { nm: string; subtype: string }[] } } }).__ppTest.annotation
        .list().filter((a) => ids.includes(a.nm)).map((a) => a.subtype).sort(),
      Object.values(made),
    )
    expect(subtypes).toEqual(['squiggly', 'strikeout', 'underline'])
    expect(errors).toEqual([])
  })

  test("the card changes a markup's kind, tags it and shows its colour's meaning", async ({ page }) => {
    const s = seed()
    await openPage2(page)
    const nm = await create(page, { subtype: 'highlight', color: '#FFD54F', quadPoints: [quad(72, baseline(9) - 10, 300, baseline(9) + 3)] })
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm))
    await select(page, nm)
    const card = page.getByRole('dialog', { name: 'Highlight' })
    await expect(card).toBeVisible()
    await expect(card.getByRole('button', { name: /Important/ })).toBeVisible()

    await card.getByRole('radio', { name: 'Underline', exact: true }).click()
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm && x.kind === 'underline'))
    const underline = page.getByRole('dialog', { name: 'Underline' })
    const tags = underline.getByRole('textbox', { name: 'Add a tag' })
    await tags.fill('Methods')
    await tags.press('Enter')
    await tags.fill('to read, later,')
    await expect.poll(async () => (await api<{ client_id: string; tags: string[] }[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`))
      .data.find((x) => x.client_id === nm)?.tags).toEqual(['later', 'Methods', 'to read'])
    await underline.getByRole('button', { name: 'Remove tag to read' }).click()
    await expect.poll(async () => (await api<{ client_id: string; tags: string[] }[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`))
      .data.find((x) => x.client_id === nm)?.tags).toEqual(['later', 'Methods'])
    const mine = await api<{ name: string; annotation_count: number }[]>(page, 'GET', '/library/tags/')
    expect(mine.data.map((t) => t.name)).toEqual(expect.arrayContaining(['Methods', 'later']))

    // Another reader sees the tags, read-only.
    const viewer = await page.context().browser()!.newPage({ storageState: storageState('viewer') })
    await openPage2(viewer, 'viewer')
    await select(viewer, nm)
    const theirs = viewer.getByRole('dialog', { name: 'Underline' })
    await expect(theirs.getByRole('list', { name: 'Tags' })).toContainText('Methods')
    await expect(theirs.getByRole('textbox', { name: 'Add a tag' })).toHaveCount(0)
    await expect(theirs.getByRole('radiogroup', { name: 'Style' })).toHaveCount(0)
    await viewer.close()
  })

  test('colour meanings can be renamed, and the card and the bar show them', async ({ page }) => {
    await openPage2(page)
    // The top bar slides away once the view has moved down the document: the top edge brings it back.
    await page.mouse.move(700, 2)
    await page.locator('[data-topbar]').getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Colour meanings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Colour meanings' })
    await dialog.getByRole('textbox', { name: 'Yellow means' }).fill('Key point')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    const labels = await api<{ color: string; label: string }[]>(page, 'GET', '/library/color-labels/')
    expect(labels.data.find((l) => l.color === '#FFD54F')?.label).toBe('Key point')

    const nm = await create(page, { subtype: 'highlight', color: '#FFD54F', quadPoints: [quad(72, baseline(11) - 10, 300, baseline(11) + 3)] })
    await select(page, nm)
    await expect(page.getByRole('dialog', { name: 'Highlight' }).getByRole('button', { name: /Key point/ })).toBeVisible()
    // Put the default back for the other tests.
    await api(page, 'PUT', '/library/color-labels/', { color: '#FFD54F', label: '' })
  })

  test('the area tool boxes a region, opens its card for a comment, and reloads as an area', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openPage2(page)
    const before = new Set((await rows(page, s.documents.text)).map((r) => r.client_id))
    await page.keyboard.press('a')
    expect((await engineState(page)).tool).toBe('square')
    const at = await page2(page)
    // From the middle of some text, so the drag draws a box rather than selecting words.
    await drag(page, at(120, baseline(14)), at(330, baseline(19)))
    await expectRows(page, s.documents.text, (r) => r.some((x) => !before.has(x.client_id) && x.kind === 'area'))
    const area = (await rows(page, s.documents.text)).find((x) => !before.has(x.client_id) && x.kind === 'area')!
    const card = page.getByRole('dialog', { name: 'Area' })
    await expect(card).toBeVisible()
    await card.getByRole('textbox', { name: 'Comment' }).fill('Figure-like block')
    await card.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await api<{ client_id: string; comment: string; rects: number[][] }[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`))
      .data.find((x) => x.client_id === area.client_id)?.comment).toBe('Figure-like block')
    const stored = (await api<{ client_id: string; rects: number[][] }[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`))
      .data.find((x) => x.client_id === area.client_id)!
    expect(stored.rects[0][0]).toBeCloseTo(120, -1)
    expect(stored.rects[0][3]).toBeCloseTo(baseline(19), -1)
    expect((await engineState(page)).tool).toBe('pointer')

    await openPage2(page)
    const reloaded = await page.evaluate(
      (nm) => (window as unknown as { __ppTest: { annotation: { list(): { nm: string; subtype: string; contents: string }[] } } }).__ppTest.annotation
        .list().find((a) => a.nm === nm),
      area.client_id,
    )
    expect(reloaded).toMatchObject({ subtype: 'square', contents: 'Figure-like block' })
    expect(errors).toEqual([])
  })

  test('a text box is typed on the page, restyled from its card, and an empty one goes away', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openPage2(page)
    const boxes = async () => (await rows(page, s.documents.text)).filter((x) => x.kind === 'freetext')
    const before = (await boxes()).length
    await page.keyboard.press('t')
    expect((await engineState(page)).tool).toBe('free-text')
    let at = await page2(page)
    await page.mouse.click(at(380, 40).x, at(380, 40).y)
    await page.keyboard.type('Check this')
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await boxes()).map((b) => b.comment)).toContain('Check this')
    const box = (await boxes()).find((b) => b.comment === 'Check this') as unknown as { client_id: string; font_size: number; color: string }
    expect(box).toMatchObject({ font_size: 12, color: '#212529' })

    await select(page, box.client_id)
    const card = page.getByRole('dialog', { name: 'Text box' })
    await card.getByRole('radio', { name: '16 pt' }).click()
    await card.getByRole('radio', { name: 'Blue' }).click()
    await expect.poll(async () => {
      const b = (await api<{ client_id: string; font_size: number; color: string }[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`))
        .data.find((x) => x.client_id === box.client_id)
      return b && [b.font_size, b.color]
    }).toEqual([16, '#1C7ED6'])

    // A box left empty is removed when typing ends.
    await page.keyboard.press('Escape')
    await page.keyboard.press('t')
    at = await page2(page)
    await page.mouse.click(at(380, 300).x, at(380, 300).y)
    await page.waitForTimeout(300)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(1500)
    expect((await boxes()).length).toBe(before + 1)
    expect(errors).toEqual([])
  })

  test('the eraser cuts part of a stroke live as one undo step, and Delete removes a selected annotation', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openPage2(page)
    const nm = await create(page, { subtype: 'ink', inkList: [[{ x: 380, y: 50 }, { x: 560, y: 50 }]], strokeWidth: 2, color: '#2F9E44' })
    await expectRows(page, s.documents.text, (r) => r.some((x) => x.client_id === nm))
    await page.keyboard.press('e')
    const opts = page.getByRole('toolbar', { name: 'Eraser options' })
    await opts.getByRole('radio', { name: 'Precision' }).click()
    await opts.getByRole('radio', { name: 'Medium' }).click()

    let patchCount = 0
    page.on('request', (req) => {
      if (req.method() === 'PATCH' && req.url().includes('/library/annotations/')) patchCount += 1
    })

    const greenPathD = () =>
      page
        .locator('[data-testid="pp-ink-normal"] path[stroke="#2F9E44"], [data-testid="pp-ink-normal"] path[stroke="#2f9e44"]')
        .first()
        .getAttribute('d')

    const at = await page2(page)
    await page.mouse.move(at(470, 30).x, at(470, 30).y)
    await page.mouse.down()
    await page.mouse.move(at(470, 70).x, at(470, 70).y, { steps: 4 })

    // Real-time part erasing: the rendered SVG path splits BEFORE mouse release, with zero premature PATCHes.
    await expect.poll(async () => ((await greenPathD())?.match(/M/g) ?? []).length).toBe(2)
    expect(patchCount).toBe(0)
    await expect(page.getByTestId('eraser-ring')).toHaveCount(0)

    await page.mouse.up()
    type Ink = { client_id: string; ink: { points: [number, number][] }[] }
    const strokes = async () => (await api<Ink[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`)).data.find((x) => x.client_id === nm)?.ink
    await expect.poll(async () => (await strokes())?.length).toBe(2)
    expect(patchCount).toBe(1)
    const [left, right] = (await strokes())!
    expect(left.points[0]).toEqual([380, 50])
    expect(left.points[left.points.length - 1][0]).toBeLessThan(470)
    expect(right.points[0][0]).toBeGreaterThan(470)
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await strokes())?.length).toBe(1)
    // Dragging on the canvas auto-hid Eraser options; tapping the active Eraser button reopens them.
    await expect(page.getByRole('toolbar', { name: 'Eraser options' })).toBeHidden()
    await page.getByRole('button', { name: 'Eraser (E)' }).click()
    await page.getByRole('toolbar', { name: 'Eraser options' }).getByRole('radio', { name: 'Stroke' }).click()

    await page.keyboard.press('v')
    await select(page, nm)
    await expect(page.getByRole('dialog', { name: 'Drawing' })).toBeVisible()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Delete')
    await expectRows(page, s.documents.text, (r) => !r.some((x) => x.client_id === nm))
    expect(errors).toEqual([])
  })

  test('eraser size changes cut width, persists across reload, and recovers cleanly from lost pointerup', async ({ page }) => {
    const errors = collectErrors(page)
    const s = seed()
    await openPage2(page)
    const nmSmall = await create(page, { subtype: 'ink', inkList: [[{ x: 360, y: 80 }, { x: 560, y: 80 }]], strokeWidth: 2, color: '#E03131' })
    const nmLarge = await create(page, { subtype: 'ink', inkList: [[{ x: 360, y: 120 }, { x: 560, y: 120 }]], strokeWidth: 2, color: '#E03131' })
    const nmBlur = await create(page, { subtype: 'ink', inkList: [[{ x: 360, y: 160 }, { x: 560, y: 160 }]], strokeWidth: 2, color: '#E03131' })
    await expectRows(page, s.documents.text, (r) => [nmSmall, nmLarge, nmBlur].every((id) => r.some((x) => x.client_id === id)))

    type Ink = { client_id: string; ink: { points: [number, number][] }[] }
    const strokesOf = async (nm: string) =>
      (await api<Ink[]>(page, 'GET', `/library/annotations/?document_id=${s.documents.text}`)).data.find((x) => x.client_id === nm)?.ink

    await page.keyboard.press('e')
    const opts = page.getByRole('toolbar', { name: 'Eraser options' })
    await opts.getByRole('radio', { name: 'Precision' }).click()
    await opts.getByRole('radio', { name: 'Small' }).click()
    const at = await page2(page)
    await drag(page, at(460, 65), at(460, 95), 4)
    await expect.poll(async () => (await strokesOf(nmSmall))?.length).toBe(2)
    const smallPieces = (await strokesOf(nmSmall))!
    const smallGap = smallPieces[1].points[0][0] - smallPieces[0].points[smallPieces[0].points.length - 1][0]

    await page.getByRole('button', { name: 'Eraser (E)' }).click()
    await opts.getByRole('radio', { name: 'Extra large' }).click()
    await drag(page, at(460, 105), at(460, 135), 4)
    await expect.poll(async () => (await strokesOf(nmLarge))?.length).toBe(2)
    const xlPieces = (await strokesOf(nmLarge))!
    const xlGap = xlPieces[1].points[0][0] - xlPieces[0].points[xlPieces[0].points.length - 1][0]
    expect(xlGap).toBeGreaterThan(smallGap * 1.8)

    // Simulate a missed pointerup (e.g. mouse released outside the browser window / focus blur):
    // watchdog commits immediately and resets the gesture controller so no extra click is needed.
    await page.mouse.move(at(460, 145).x, at(460, 145).y)
    await page.mouse.down()
    await page.mouse.move(at(460, 175).x, at(460, 175).y, { steps: 4 })
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    await expect.poll(async () => (await strokesOf(nmBlur))?.length).toBe(2)
    // Next drag works immediately on the first try (not swallowed by a stuck gesture).
    await page.mouse.up()
    await drag(page, at(500, 145), at(500, 175), 4)
    await expect.poll(async () => (await strokesOf(nmBlur))?.length).toBe(3)

    // Eraser size persists across reload.
    await openPage2(page)
    await page.keyboard.press('e')
    const reopened = page.getByRole('toolbar', { name: 'Eraser options' })
    await expect(reopened.getByRole('radio', { name: 'Extra large' })).toHaveAttribute('aria-checked', 'true')

    // Restore defaults for other tests.
    await reopened.getByRole('radio', { name: 'Medium' }).click()
    await reopened.getByRole('radio', { name: 'Stroke' }).click()
    expect(errors).toEqual([])
  })

  test('the pill groups the tools and marks the one in use softly', async ({ page }) => {
    await openPage2(page)
    const pill = page.locator('div:has(> [role=group][aria-label=Mark])').first()
    await expect(pill.getByRole('group', { name: 'Mark' }).getByRole('button')).toHaveCount(3)
    const add = pill.getByRole('group', { name: 'Add' })
    await expect(add.getByRole('button')).toHaveCount(3)
    await add.getByRole('button', { name: /^Text box/ }).click()
    const pressed = add.getByRole('button', { name: /^Text box/ })
    await expect(pressed).toHaveAttribute('aria-pressed', 'true')
    // Not the solid primary block the tools used to have.
    const bg = await pressed.evaluate((el) => getComputedStyle(el).backgroundColor)
    const primary = await page.evaluate(() => {
      const probe = document.createElement('div')
      probe.style.background = 'var(--primary)'
      document.body.append(probe)
      const c = getComputedStyle(probe).backgroundColor
      probe.remove()
      return c
    })
    expect(bg).not.toBe(primary)
    await expect(page.getByRole('toolbar', { name: 'Text box options' })).toBeVisible()
  })
})

test.describe('on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('the bar fits one row and the Add menu picks note, text box and area', async ({ page }) => {
    await openDocument(page, seed().documents.text)
    const bar = page.locator('input[aria-label="Page number"]:visible').locator('xpath=ancestor::div[contains(@class,"border-t")][1]')
    const box = await bar.boundingBox()
    expect(box!.height).toBeLessThanOrEqual(50)
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    for (const [name, tool] of [['Comment pin', 'note'], ['Text box', 'free-text'], ['Area', 'square']] as const) {
      await page.getByRole('button', { name: /^Add a note|\(add tools\)/ }).tap()
      await page.getByRole('button', { name, exact: true }).tap()
      expect((await engineState(page)).tool).toBe(tool)
    }

    // Eraser options (mode + 4 sizes) fit cleanly on one single row on a 390 px phone.
    await page.getByRole('button', { name: 'Eraser (E)' }).tap()
    const eraserOpts = page.getByRole('toolbar', { name: 'Eraser options' })
    await expect(eraserOpts).toBeVisible()
    const eraserBox = await eraserOpts.boundingBox()
    expect(eraserBox && eraserBox.height <= 48 && eraserBox.x >= 0 && eraserBox.x + eraserBox.width <= 390).toBe(true)
    for (const label of ['Stroke', 'Precision', 'Small', 'Medium', 'Large', 'Extra large']) {
      await expect(eraserOpts.getByRole('radio', { name: label, exact: true })).toBeVisible()
    }

    // Ultra-narrow phone (320 px): Draw and Eraser fold into the Add menu so the bar never overflows.
    await page.setViewportSize({ width: 320, height: 640 })
    await expect.poll(() => bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.getByRole('button', { name: /^Add a note|\(add tools\)/ }).tap()
    await page.getByRole('button', { name: 'Draw', exact: true }).tap()
    expect((await engineState(page)).tool).toBe('ink')
  })
})
