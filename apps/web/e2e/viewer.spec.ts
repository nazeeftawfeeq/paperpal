/**
 * The viewer against the real API: loading, saving, undo/redo, roles and PDF JavaScript.
 * The checks go through the engine (`window.__ppTest`, development only) and the API, not
 * through toolbar buttons, so they survive changes to the viewer's interface.
 */
import { expect, test, type Page } from '@playwright/test'
import { api, collectErrors, engineAnnotations, expectRows, openDocument, rows, seed, storageState } from './env'

/** Make a highlight on the first page the way a tool would (a local change). */
function createHighlight(page: Page, color = '#FFD54F'): Promise<string> {
  return page.evaluate(async (color) => {
    type T = { annotation: { create(page: unknown, draft: unknown): Promise<{ annotation: { nm: string } }> }; pages: { ref: unknown }[] }
    const t = (window as unknown as { __ppTest: T }).__ppTest
    const q = { upperLeft: { x: 72, y: 600 }, upperRight: { x: 250, y: 600 }, lowerLeft: { x: 72, y: 612 }, lowerRight: { x: 250, y: 612 } }
    const { annotation } = await t.annotation.create(t.pages[0].ref, { subtype: 'highlight', color, quadPoints: [q] })
    return annotation.nm
  }, color)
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
})
