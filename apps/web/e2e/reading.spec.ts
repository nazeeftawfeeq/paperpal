/**
 * The reading experience (specs/viewer.md Phase 2) on the seeded six-page document with an
 * outline and the word "zebrafish" on pages 3 (twice) and 5: thumbnails, contents, search, the
 * saved reading position, keyboard shortcuts, the command palette and shortcuts sheet, themes,
 * focus mode and the top bar that hides while you read.
 */
import { expect, test, type Page } from '@playwright/test'
import { apiAs, collectErrors, openDocument, seed, shownPage, stageState, storageState, type Role } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

/** Each test starts at the first page: earlier tests (and runs) leave a saved position behind. */
async function freshStart(role: Role) {
  const { status } = await apiAs(role, 'PUT', `/library/documents/${seed().documents.reading}/reading-state/`, FRESH)
  expect(status).toBe(200)
}

/** Open the reading document and wait until the saved position (the first page) is applied. */
async function open(page: Page) {
  await openDocument(page, seed().documents.reading)
  await waitForPosition(page)
  await expect.poll(() => shownPage(page)).toBe(1)
}

const waitForPosition = (page: Page) =>
  page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)

const bar = (page: Page) => page.locator('[data-topbar]')
const searchCount = (page: Page) => page.getByTestId('search-count')

test.describe('reading, as the owner', () => {
  test.use({ storageState: storageState('owner') })
  test.beforeEach(() => freshStart('owner'))

  test('thumbnails follow the page and go to the one clicked', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await page.keyboard.press('Alt+1')
    const thumbs = page.getByTestId('thumbnails')
    await expect(thumbs.getByRole('button', { name: 'Page 1' })).toHaveAttribute('aria-current', 'page')
    await thumbs.getByRole('button', { name: 'Page 3' }).click()
    await expect.poll(() => shownPage(page)).toBe(3)
    await expect(thumbs.getByRole('button', { name: 'Page 3' })).toHaveAttribute('aria-current', 'page')
    // Going to the last page brings its thumbnail into the strip.
    await page.keyboard.press('End')
    await expect.poll(() => shownPage(page)).toBe(6)
    await expect
      .poll(async () => {
        const strip = await thumbs.boundingBox()
        const thumb = await thumbs.getByRole('button', { name: 'Page 6' }).boundingBox()
        return !!strip && !!thumb && thumb.y >= strip.y && thumb.y + thumb.height <= strip.y + strip.height
      })
      .toBe(true)
    expect(errors).toEqual([])
  })

  test('the contents list the outline and go where an item points, /A actions too', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Alt+2')
    const tree = page.getByRole('tree', { name: 'Contents' })
    // "2 Methods" opens expanded, as the file says (/Count above 0); it collapses and expands.
    await expect(tree.getByRole('treeitem')).toHaveCount(6)
    await tree.getByRole('button', { name: 'Collapse 2 Methods' }).click()
    await expect(tree.getByRole('treeitem')).toHaveCount(4)
    await tree.getByRole('button', { name: '4 Discussion' }).click() // an /A GoTo action
    await expect.poll(() => shownPage(page)).toBe(6)
    await tree.getByRole('button', { name: 'Expand 2 Methods' }).click()
    await tree.getByRole('button', { name: '2.2 Model' }).click()
    await expect.poll(() => shownPage(page)).toBe(4)
    await expect(tree.locator('[aria-current="location"]')).toHaveText('2.2 Model')
  })

  test('search finds every match, lists them by page and steps through them', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Control+f')
    const box = page.getByRole('searchbox', { name: 'Search in document' })
    await expect(box).toBeFocused()
    // Typed in the box, a shortcut letter is just text: "r" doesn't rotate the page.
    await box.pressSequentially('zebrafish')
    await expect(searchCount(page)).toHaveText('1 of 3')
    expect((await stageState(page)).rotation).toBe(0)
    const list = page.getByRole('list', { name: 'Matches' })
    await expect(list.getByRole('heading')).toHaveText(['Page 3', 'Page 5'])
    await expect(list.getByRole('listitem')).toHaveCount(3)
    // The first match is shown at once, and Enter steps to the next.
    await expect.poll(() => shownPage(page)).toBe(3)
    await box.press('Enter')
    await expect(searchCount(page)).toHaveText('2 of 3')
    await page.keyboard.press('F3')
    await expect(searchCount(page)).toHaveText('3 of 3')
    await expect.poll(() => shownPage(page)).toBe(5)
    await box.press('Shift+Enter')
    await expect(searchCount(page)).toHaveText('2 of 3')
    // Thumbnails count the matches on each page.
    await page.keyboard.press('Alt+1')
    await expect(page.getByTestId('thumbnails').getByRole('button', { name: 'Page 3, 2 matches' })).toBeVisible()
    // With the list closed, the pill over the pages still steps through, and clears the search.
    await expect(page.getByRole('button', { name: 'Clear search' })).toBeVisible()
    await page.getByRole('button', { name: 'Next match' }).click()
    await expect(page.getByRole('button', { name: /of 3/ })).toHaveText('3 of 3')
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect(page.getByRole('button', { name: 'Next match' })).toHaveCount(0)
  })

  test('match case and whole words narrow the search', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Control+f')
    const box = page.getByRole('searchbox', { name: 'Search in document' })
    await box.fill('Zebra')
    await expect(searchCount(page)).toHaveText('1 of 3')
    await page.getByRole('button', { name: 'Whole words' }).click()
    await expect(searchCount(page)).toHaveText('No matches')
    await page.getByRole('button', { name: 'Whole words' }).click()
    await page.getByRole('button', { name: 'Match case' }).click()
    await expect(searchCount(page)).toHaveText('No matches')
    // Escape clears the box and the highlights.
    await box.press('Escape')
    await expect(box).toHaveValue('')
    await expect(searchCount(page)).toHaveText('')
  })

  test('reopens where you left off: page, spot, zoom and rotation', async ({ page }) => {
    await open(page)
    await page.evaluate(() => {
      type S = { zoomTo(z: number): void; goToPage(i: number, o?: unknown): void; setViewRotation(r: number): void }
      const s = (window as unknown as { __ppTest: { stage: S } }).__ppTest.stage
      s.setViewRotation(90)
      s.zoomTo(1.5)
      s.goToPage(3, { behavior: 'instant' })
    })
    // Saved a second after the view stops moving.
    await expect
      .poll(async () => (await apiAs<typeof FRESH>('owner', 'GET', `/library/documents/${seed().documents.reading}/reading-state/`)).data)
      .toMatchObject({ page_index: 3, zoom_mode: 'custom', zoom: 1.5, rotation: 90 })
    await page.reload()
    await waitForPosition(page)
    await expect.poll(() => stageState(page)).toMatchObject({ pageIndex: 3, zoom: 1.5, mode: 'custom', rotation: 90 })
  })

  test('a fit mode is saved as the mode, not its level', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Control+2')
    expect((await stageState(page)).mode).toBe('fit-width')
    await page.keyboard.press('End')
    await expect
      .poll(async () => (await apiAs<typeof FRESH>('owner', 'GET', `/library/documents/${seed().documents.reading}/reading-state/`)).data)
      .toMatchObject({ page_index: 5, zoom_mode: 'fit-width' })
  })

  test('keyboard: pages, zoom, fits and rotation', async ({ page }) => {
    await open(page)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => shownPage(page)).toBe(2)
    await page.keyboard.press('End')
    await expect.poll(() => shownPage(page)).toBe(6)
    await page.keyboard.press('Home')
    await expect.poll(() => shownPage(page)).toBe(1)
    await page.keyboard.press('Control+1')
    expect(await stageState(page)).toMatchObject({ zoom: 1, mode: 'custom' })
    await page.keyboard.press('Control+=')
    expect((await stageState(page)).zoom).toBeGreaterThan(1)
    await page.keyboard.press('-')
    await page.keyboard.press('-')
    expect((await stageState(page)).zoom).toBeLessThan(1)
    await page.keyboard.press('Control+0')
    expect((await stageState(page)).mode).toBe('fit-page')
    await page.keyboard.press('r')
    expect((await stageState(page)).rotation).toBe(90)
    await page.keyboard.press('Shift+R')
    expect((await stageState(page)).rotation).toBe(0)
  })

  test('the command palette runs commands, goes to a page and searches', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog')
    const input = palette.getByRole('combobox')
    await input.fill('4')
    await palette.getByRole('option', { name: 'Go to page 4' }).click()
    await expect(palette).toBeHidden()
    await expect.poll(() => shownPage(page)).toBe(4)

    await page.keyboard.press('Control+k')
    await input.fill('dark')
    // Matched by words, so "Dark theme" is first, not a scattered-letter match.
    await expect(palette.getByRole('option').first()).toHaveText('Dark theme')
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    await page.keyboard.press('Control+k')
    await input.fill('zebrafish')
    await palette.getByRole('option', { name: /Find “zebrafish”/ }).click()
    await expect(searchCount(page)).toHaveText('1 of 3')
    await page.getByRole('searchbox', { name: 'Search in document' }).press('Escape')
    // Put the theme back for the other tests.
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
      localStorage.setItem('pp-viewer-theme', 'light')
    })
  })

  test('? opens the shortcuts sheet, listing what the keys do', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Shift+?')
    const sheet = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(sheet).toBeVisible()
    for (const label of ['Next page', 'Search in document', 'Rotate clockwise', 'Focus mode', 'Highlight']) {
      await expect(sheet.getByText(label, { exact: true })).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
  })

  test('sepia tints the pages; focus mode leaves only the pages', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await page.keyboard.press('Control+k')
    await page.getByRole('dialog').getByRole('combobox').fill('sepia')
    await page.keyboard.press('Enter')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    // The tint is multiplied over each page.
    await expect(page.locator('div[style*="--page-tint"]').first()).toBeAttached()

    await page.keyboard.press('Alt+1')
    await expect(page.getByTestId('left-sidebar')).toBeVisible()
    await page.mouse.move(700, 500)
    await page.keyboard.press('f')
    await expect(bar(page)).toHaveAttribute('data-hidden', 'true')
    await expect(page.getByTestId('left-sidebar')).toHaveCount(0)
    // The mouse at the top edge brings the floating bar back, with a way out.
    await page.mouse.move(700, 10)
    await expect(bar(page)).not.toHaveAttribute('data-hidden')
    await page.getByRole('button', { name: 'Leave focus mode' }).click()
    await expect(page.getByTestId('left-sidebar')).toBeVisible()
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
      localStorage.setItem('pp-viewer-theme', 'light')
    })
    expect(errors).toEqual([])
  })

  test('the desktop top bar stays static on scroll and toggles the collapsible left sidebar', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await page.mouse.move(700, 500)
    await expect(bar(page)).not.toHaveAttribute('data-floating')
    await expect(bar(page)).not.toHaveAttribute('data-hidden')
    await page.mouse.wheel(0, 600)
    await page.waitForTimeout(150)
    await expect(bar(page)).not.toHaveAttribute('data-hidden')

    // Left sidebar starts closed with no permanent rail; top-bar toggle opens it with Pages/Contents/Search tabs.
    await expect(page.getByTestId('left-sidebar')).toHaveCount(0)
    const toggle = bar(page).getByRole('button', { name: 'Document sidebar' })
    await toggle.click()
    const sidebar = page.getByTestId('left-sidebar')
    await expect(sidebar).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await sidebar.getByRole('tab', { name: 'Contents' }).click()
    await expect(sidebar.getByRole('tree', { name: 'Contents' })).toBeVisible()
    await sidebar.getByRole('tab', { name: 'Search' }).click()
    await expect(sidebar.getByRole('searchbox', { name: 'Search in document' })).toBeFocused()
    await sidebar.getByRole('button', { name: 'Close sidebar' }).click()
    await expect(sidebar).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

test.describe('reading, as a viewer', () => {
  test.use({ storageState: storageState('viewer') })
  test.beforeEach(() => freshStart('viewer'))

  test('a read-only reader keeps their own reading position', async ({ page }) => {
    await open(page)
    await page.keyboard.press('End')
    await expect
      .poll(async () => (await apiAs<typeof FRESH>('viewer', 'GET', `/library/documents/${seed().documents.reading}/reading-state/`)).data)
      .toMatchObject({ page_index: 5 })
    // The owner's position is their own.
    const owner = await apiAs<typeof FRESH>('owner', 'GET', `/library/documents/${seed().documents.reading}/reading-state/`)
    expect(owner.data?.page_index).not.toBe(5)
    // No tools in the palette for a viewer.
    await page.keyboard.press('Control+k')
    await page.getByRole('dialog').getByRole('combobox').fill('eraser')
    await expect(page.getByRole('dialog').getByRole('option', { name: 'Eraser', exact: true })).toHaveCount(0)
    await expect(page.getByRole('dialog').getByRole('option', { name: /Find “eraser”/ })).toBeVisible()
  })
})

test.describe('reading on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test.beforeEach(() => freshStart('owner'))

  test('search, pages and contents open in a sheet', async ({ page }) => {
    const errors = collectErrors(page)
    await open(page)
    await page.getByRole('button', { name: 'Search in document' }).click()
    const sheet = page.getByRole('region', { name: 'Pages, contents and search' })
    await expect(sheet).toBeVisible()
    await sheet.getByRole('searchbox').fill('zebrafish')
    await expect(searchCount(page)).toHaveText('1 of 3')
    // Picking a match closes the sheet to show it.
    await sheet.getByRole('listitem').last().click()
    await expect(sheet).toBeHidden()
    await expect.poll(() => shownPage(page)).toBe(5)
    // The jump down put the top bar away; scrolling back up brings it.
    await expect(bar(page)).toHaveAttribute('data-hidden', 'true')
    await page.evaluate(() => (window as unknown as { __ppTest: { stage: { scrollBy(o: unknown): void } } }).__ppTest.stage.scrollBy({ top: -200 }))
    await expect(bar(page)).not.toHaveAttribute('data-hidden')
    await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: 'Contents' }).click()
    await expect(sheet.getByRole('tree', { name: 'Contents' })).toBeVisible()
    expect(errors).toEqual([])
  })
})
