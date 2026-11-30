/**
 * Web authentication & extension-connect end-to-end checks (specs/auth.md, specs/ui-revamp.md Phase 0):
 * - Unauthenticated redirect to `/login` (with `?next=` preservation for deep links)
 * - Split landing layout on desktop (`>= 900px`) and single-column card on mobile (`390x844`)
 * - OAuth callback error banners (`?error=unverified_email`, `?error=social`)
 * - Demo login via httpOnly cookie session (no JWT tokens in localStorage) + logout flow
 * - `/connect-extension` mint, list, revoke flow for a real account and demo restriction
 * - Signed-in visit to `/login` redirects to `/library`
 */
import { expect, test } from '@playwright/test'
import { collectErrors, storageState } from './env'

/** Chromium logs a network-layer 401 console error for the expected unauthenticated `/accounts/me/` check. */
const unexpectedErrors = (errors: string[]) =>
  errors.filter((e) => !e.includes('status of 401 (Unauthorized)'))

test.describe('Auth — unauthenticated, login & demo flows', () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('redirects unauthenticated routes to /login and preserves deep-link ?next=', async ({ page }) => {
    const errors = collectErrors(page)

    await page.goto('/library')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('heading', { name: /quieter place to read research/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /continue with google/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /continue with github/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /try the demo/i })).toBeVisible()

    // Desktop (>= 900px) shows the right-hand framed viewer preview with 3-pill switcher
    await expect(page.getByLabel('PaperPal viewer preview')).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Ask & Cite' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: 'Annotate' }).click()
    await expect(page.getByRole('tab', { name: 'Annotate' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: 'Notebook' }).click()
    await expect(page.getByRole('tab', { name: 'Notebook' })).toHaveAttribute('aria-selected', 'true')

    // Quiet top-right theme toggle flips data-theme cleanly
    const initialTheme = await page.locator('html').getAttribute('data-theme')
    await page.getByRole('button', { name: /switch to (light|dark) mode/i }).click()
    const nextTheme = await page.locator('html').getAttribute('data-theme')
    expect(nextTheme).not.toBe(initialTheme)

    // Deep link preserves ?next=
    await page.goto('/connect-extension')
    await expect(page).toHaveURL(/\/login\?next=%2Fconnect-extension$/)

    // Old /register bookmark redirects cleanly to /login (no password registration form)
    await page.goto('/register')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByRole('button', { name: /^register$/i })).toHaveCount(0)

    expect(unexpectedErrors(errors)).toEqual([])
  })

  test('renders centered card with viewer preview below on phone viewport (390x844)', async ({ page }) => {
    const errors = collectErrors(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/login')

    await expect(page.getByRole('button', { name: /continue with google/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /continue with github/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /try the demo/i })).toBeVisible()

    const preview = page.getByLabel('PaperPal viewer preview')
    await expect(preview).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)
    expect(overflow).toBe(false)

    expect(unexpectedErrors(errors)).toEqual([])
  })

  test('displays clear alerts for OAuth callback errors', async ({ page }) => {
    await page.goto('/login?error=unverified_email')
    await expect(page.getByRole('alert')).toContainText(/verified email/i)

    await page.goto('/login?error=social')
    await expect(page.getByRole('alert')).toContainText(/provider/i)
  })

  test('demo login starts an httpOnly cookie session, supports /connect-extension guard, and logs out cleanly', async ({ page, context }) => {
    const errors = collectErrors(page)
    await page.goto('/login')

    await page.getByRole('button', { name: /try the demo/i }).click()
    await expect(page).toHaveURL(/\/library$/)

    // Session lives in an httpOnly cookie; localStorage holds zero JWT tokens
    const cookies = await context.cookies()
    const sessionCookie = cookies.find((c) => c.name === 'sessionid')
    expect(sessionCookie).toBeTruthy()
    expect(sessionCookie?.httpOnly).toBe(true)

    const tokens = await page.evaluate(() => ({
      access: localStorage.getItem('access'),
      refresh: localStorage.getItem('refresh'),
    }))
    expect(tokens).toEqual({ access: null, refresh: null })

    // Account menu shows Signed in as (demo), Connect extension, and Log out (no old stubs)
    await page.getByRole('button', { name: 'Account menu' }).click()
    await expect(page.getByText(/signed in as \(demo\)/i)).toBeVisible()
    await expect(page.getByRole('link', { name: /connect extension/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /log out/i })).toBeVisible()
    await expect(page.getByRole('button', { name: /^profile$/i })).toHaveCount(0)

    // Navigating to /connect-extension as demo shows the restriction notice
    await page.getByRole('link', { name: /connect extension/i }).click()
    await expect(page).toHaveURL(/\/connect-extension$/)
    await expect(page.getByRole('alert')).toContainText(/demo account can't connect/i)
    await expect(page.getByRole('button', { name: /^connect extension$/i })).toHaveCount(0)

    // Go back to library and log out
    await page.getByRole('link', { name: /back to library/i }).click()
    await expect(page).toHaveURL(/\/library$/)
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: /log out/i }).click()
    await expect(page).toHaveURL(/\/login$/)

    // Session is gone: visiting /library redirects back to /login
    await page.goto('/library')
    await expect(page).toHaveURL(/\/login$/)

    expect(unexpectedErrors(errors)).toEqual([])
  })
})

test.describe('Auth — signed-in user & /connect-extension', () => {
  test.use({ storageState: storageState('owner') })

  test('redirects signed-in users away from /login to /library', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('/login')
    await expect(page).toHaveURL(/\/library$/)
    expect(errors).toEqual([])
  })

  test('mints, lists, and revokes Chrome extension tokens on /connect-extension', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('/connect-extension')

    await expect(page.getByRole('heading', { name: /connect chrome extension/i })).toBeVisible()
    await expect(page.getByText(/active connections/i)).toContainText('(0)')

    // Mint a connection token
    await page.getByRole('button', { name: /connect extension/i }).click()
    await expect(page.getByText(/active connections/i)).toContainText('(1)')
    await expect(page.locator('code').first()).toContainText(/^pp_ext_/)

    // Revoke the token
    await page.getByRole('button', { name: /revoke/i }).first().click()
    await expect(page.getByText(/active connections/i)).toContainText('(0)')
    await expect(page.getByText(/no active extension connections/i)).toBeVisible()

    expect(errors).toEqual([])
  })
})
