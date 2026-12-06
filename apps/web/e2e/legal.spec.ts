/**
 * The public privacy page (specs/privacy-page.md §6): reachable logged out and in, linked from
 * /login and Settings, deep links, the desktop scroll-spy rail, the theme toggle, the phone layout,
 * no third-party requests, and the configured contact address.
 */
import { expect, test, type Page } from '@playwright/test'
import { BASE_URL, collectErrors, storageState } from './env'

const CONTACT = process.env.E2E_CONTACT_EMAIL ?? 'hello@nazeef.dev'

function heading(page: Page, name: string | RegExp) {
  return page.getByRole('heading', { level: 2, name })
}

/** True when `locator`'s top edge is inside the viewport. */
async function inViewport(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel)
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.top >= -1 && r.top < window.innerHeight
  }, selector)
}

test.describe('Privacy page, logged out', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('loads without a redirect and shows the title and date', async ({ page }) => {
    const errors = collectErrors(page)
    const response = await page.goto('/privacy')
    expect(response?.status()).toBe(200)
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await expect(page.getByText(/Last updated/)).toContainText('6 December 2026')
    await expect(page.locator('time')).toHaveAttribute('datetime', '2026-12-06')
    await expect(page).toHaveTitle('Privacy · PaperPal')
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      'How PaperPal handles your data, in plain language.',
    )
    await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in' })).toBeVisible()
    // The /accounts/me/ 401 of a logged-out visitor is expected; nothing else may fail.
    expect(errors.filter((e) => !/401|Unauthorized/.test(e))).toEqual([])
  })

  test('the /login footer links to it', async ({ page }) => {
    await page.goto('/login')
    await page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' }).click()
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  })

  test('a deep link scrolls to its section', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/privacy#cookies')
    await expect(heading(page, 'Cookies and browser storage')).toBeVisible()
    await expect.poll(() => inViewport(page, '#cookies')).toBe(true)
    // ...and the rail marks it as the section being read.
    const rail = page.getByRole('navigation', { name: 'On this page' })
    await expect(rail.getByRole('link', { name: 'Cookies and browser storage' })).toHaveAttribute('aria-current', 'location')
  })

  test('the desktop rail follows the scroll and jumps on click', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/privacy')
    const rail = page.getByRole('navigation', { name: 'On this page' })
    await expect(rail).toBeVisible()
    await expect(rail.getByRole('link', { name: 'The short version' })).toHaveAttribute('aria-current', 'location')

    // Scroll the page's own scroll container so "Sharing with other people" is near the top.
    await page.evaluate(() => {
      const root = document.querySelector('[data-legal-page]') as HTMLElement
      const target = document.getElementById('sharing') as HTMLElement
      root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top - 40
    })
    await expect(rail.getByRole('link', { name: 'Sharing with other people' })).toHaveAttribute('aria-current', 'location')

    await rail.getByRole('link', { name: 'Who else handles it' }).click()
    await expect.poll(() => inViewport(page, '#who-else-handles-it')).toBe(true)
    await expect(page).toHaveURL(/#who-else-handles-it$/)
    await expect(rail.getByRole('link', { name: 'Who else handles it' })).toHaveAttribute('aria-current', 'location')
  })

  test('the theme toggle switches data-theme', async ({ page }) => {
    await page.goto('/privacy')
    const html = page.locator('html')
    const before = await html.getAttribute('data-theme')
    await page.getByRole('banner').getByRole('button', { name: /Switch to (dark|light) mode/ }).click()
    await expect(html).not.toHaveAttribute('data-theme', before ?? '')
    await page.evaluate(() => localStorage.setItem('pp-theme', 'light'))
  })

  test('makes no third-party requests', async ({ page }) => {
    const appOrigin = new URL(BASE_URL).origin
    const foreign: string[] = []
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (!['http:', 'https:'].includes(url.protocol)) return
      if (url.origin !== appOrigin) foreign.push(req.url())
    })
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect(foreign).toEqual([])
  })

  test('the contact address is the configured one and scrolling to the bottom leaves no extra space below the footer', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/privacy#contact')
    const links = page.locator(`main a[href="mailto:${CONTACT}"]`)
    await expect(links.first()).toBeVisible()
    expect(await links.count()).toBeGreaterThanOrEqual(2) // "Your choices" and "Contact"
    await expect(page.getByRole('button', { name: `Copy ${CONTACT}` }).first()).toBeVisible()

    // Positioned .sr-only spans must stay inside [data-legal-page] and never inflate documentElement.
    const layout = await page.evaluate(() => ({
      docScrollH: document.documentElement.scrollHeight,
      docScrollTop: document.documentElement.scrollTop,
      winH: window.innerHeight,
      footerBottom: Math.round(document.querySelector('footer')!.getBoundingClientRect().bottom),
    }))
    expect(layout.docScrollH).toBeLessThanOrEqual(layout.winH)
    expect(layout.docScrollTop).toBe(0)
    expect(layout.footerBottom).toBeGreaterThanOrEqual(layout.winH - 2)
    await expect(page.getByRole('banner')).toBeVisible()
  })

  test.describe('at phone size', () => {
    test.use({ viewport: { width: 390, height: 844 } })

    test('has no sideways scroll, shows the services as cards and opens the contents', async ({ page }) => {
      await page.goto('/privacy')
      await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()

      const overflow = await page.evaluate(() => {
        const root = document.querySelector('[data-legal-page]') as HTMLElement
        return { scroll: root.scrollWidth, client: root.clientWidth, doc: document.documentElement.scrollWidth, win: window.innerWidth }
      })
      expect(overflow.scroll).toBeLessThanOrEqual(overflow.client)
      expect(overflow.doc).toBeLessThanOrEqual(overflow.win)

      await expect(page.getByTestId('processors-table')).toBeHidden()
      await expect(page.getByTestId('processors-cards')).toBeVisible()
      await expect(page.getByTestId('processors-cards').getByRole('listitem')).toHaveCount(6)

      const toggle = page.getByRole('button', { name: 'On this page' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      const contents = page.getByRole('navigation', { name: 'On this page' })
      await contents.getByRole('link', { name: 'Children' }).click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect.poll(() => inViewport(page, '#children')).toBe(true)
    })
  })
})

test.describe('Privacy page, logged in (owner)', () => {
  test.use({ storageState: storageState('owner') })

  test('offers the way back into the app', async ({ page }) => {
    await page.goto('/privacy')
    const back = page.getByRole('banner').getByRole('link', { name: 'Back to PaperPal' })
    await expect(back).toBeVisible()
    await back.click()
    await expect(page).toHaveURL(/\/library/)
  })

  test('the Settings modal links to it', async ({ page }) => {
    await page.goto('/library')
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('link', { name: /How PaperPal handles your data/ }).click()
    await expect(page).toHaveURL(/\/privacy$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0)
  })
})
