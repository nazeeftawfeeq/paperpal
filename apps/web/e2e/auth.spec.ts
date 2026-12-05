/**
 * Web authentication & extension-connect end-to-end checks (specs/auth.md, specs/ui-revamp.md Phase 0):
 * - Unauthenticated redirect to `/login` (with `?next=` preservation for deep links)
 * - Split landing layout on desktop (`>= 900px`) and single-column card on mobile (`390x844`)
 * - OAuth callback error banners (`?error=unverified_email`, `?error=social`)
 * - Demo login via httpOnly cookie session (no JWT tokens in localStorage) + logout flow
 * - The Chrome extension: the top bar's puzzle popover (connect, then open the side panel; demo
 *   restriction), Settings → Extension (one-time token, list, revoke) and the `/connect-extension`
 *   redirect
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

    // Desktop (>= 900px) shows the right-hand framed viewer preview with 3-pill switcher & theme preview swatch
    await expect(page.getByLabel('PaperPal viewer preview')).toBeVisible()
    await expect(page.getByRole('tab', { name: 'Ask & Cite' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: 'Annotate' }).click()
    await expect(page.getByRole('tab', { name: 'Annotate' })).toHaveAttribute('aria-selected', 'true')
    await page.getByRole('tab', { name: 'Notebook' }).click()
    await expect(page.getByRole('tab', { name: 'Notebook' })).toHaveAttribute('aria-selected', 'true')

    // 3-dot Light / Sepia / Dark preview swatch updates only the showcase frame
    const previewPanel = page.locator('[data-preview-theme]')
    await page.getByRole('radio', { name: 'Sepia reader preview' }).click()
    await expect(previewPanel).toHaveAttribute('data-preview-theme', 'sepia')
    await page.getByRole('radio', { name: 'Dark reader preview' }).click()
    await expect(previewPanel).toHaveAttribute('data-preview-theme', 'dark')

    // Quiet top-right theme toggle flips data-theme cleanly and re-syncs the preview
    const initialTheme = await page.locator('html').getAttribute('data-theme')
    await page.getByRole('button', { name: /switch to (light|dark) mode/i }).click()
    const nextTheme = await page.locator('html').getAttribute('data-theme')
    expect(nextTheme).not.toBe(initialTheme)
    await expect(previewPanel).toHaveAttribute('data-preview-theme', nextTheme === 'dark' ? 'dark' : 'light')

    // Below-the-fold editorial sections are rendered cleanly with zero horizontal overflow
    await expect(page.getByRole('heading', { name: /three quiet steps/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /twelve open-licensed reads/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /built on real pdf standards/i })).toBeVisible()
    await expect(page.getByRole('heading', { name: /ready for a calmer reading workflow/i })).toBeVisible()
    const desktopOverflow = await page.evaluate(() => {
      const root = document.querySelector('[data-landing-page]') as HTMLElement | null
      return {
        doc: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        root: Boolean(root && root.scrollWidth > root.clientWidth),
      }
    })
    expect(desktopOverflow).toEqual({ doc: false, root: false })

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
    const overflow = await page.evaluate(() => {
      const root = document.querySelector('[data-landing-page]') as HTMLElement | null
      return (
        document.documentElement.scrollWidth > document.documentElement.clientWidth ||
        Boolean(root && root.scrollWidth > root.clientWidth)
      )
    })
    expect(overflow).toBe(false)

    // Tablet portrait (768x1024) also has zero horizontal overflow
    await page.setViewportSize({ width: 768, height: 1024 })
    const tabletOverflow = await page.evaluate(() => {
      const root = document.querySelector('[data-landing-page]') as HTMLElement | null
      return (
        document.documentElement.scrollWidth > document.documentElement.clientWidth ||
        Boolean(root && root.scrollWidth > root.clientWidth)
      )
    })
    expect(tabletOverflow).toBe(false)

    expect(unexpectedErrors(errors)).toEqual([])
  })

  test('displays clear alerts for OAuth callback errors', async ({ page }) => {
    await page.goto('/login?error=unverified_email')
    await expect(page.getByRole('alert')).toContainText(/verified email/i)

    await page.goto('/login?error=social')
    await expect(page.getByRole('alert')).toContainText(/provider/i)
  })

  test('demo login starts an httpOnly cookie session, is refused the extension, and logs out cleanly', async ({ page, context }) => {
    const errors = collectErrors(page)
    await page.goto('/login')

    await page.getByRole('button', { name: /try the demo/i }).click()
    await expect(page).toHaveURL(/\/library$/)
    await expect(page.getByTestId('demo-banner')).toContainText(
      /9 papers & 3 articles on the history, craft & future of video games/i,
    )

    // Demo login auto-starts Beat 1 of the interactive guide while keeping /library URL clean
    await expect(page.getByTestId('guide-card')).toBeVisible()
    await expect(page.getByTestId('guide-card')).toHaveAttribute('data-guide-track', 'demo')
    await expect(page.getByTestId('guide-card')).toHaveAttribute('data-guide-step', 'demo-1-archive')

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

    // Account menu shows Signed in as (demo) and Log out (no old stubs; the extension moved to the top bar)
    await page.getByRole('button', { name: 'Account menu' }).click()
    await expect(page.getByText(/signed in as \(demo\)/i)).toBeVisible()
    await expect(page.getByRole('button', { name: /log out/i })).toBeVisible()
    await expect(page.getByRole('link', { name: /connect extension/i })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^profile$/i })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // The top bar's puzzle (the demo never asks the extension) opens a popover that says the
    // demo can't connect, but still where to get the extension (GitHub Releases, unpacked zip)
    const extensionButton = page.getByTestId('extension-button')
    await expect(extensionButton).toHaveAttribute('data-extension-status', 'unknown')
    await extensionButton.click()
    const popover = page.getByTestId('extension-popover')
    await expect(popover).toHaveAttribute('data-view', 'demo')
    await expect(popover).toContainText(/demo account can't connect/i)
    await expect(popover.getByTestId('extension-connect')).toHaveCount(0)
    await expect(popover.getByTestId('install-extension-card')).toContainText(/load unpacked/i)
    await expect(popover.getByTestId('install-extension-download')).toHaveAttribute('href', /\/releases\/latest$/)
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)

    // Log out
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: /log out/i }).click()
    await expect(page).toHaveURL(/\/login$/)

    // Session is gone: visiting /library redirects back to /login
    await page.goto('/library')
    await expect(page).toHaveURL(/\/login$/)

    expect(unexpectedErrors(errors)).toEqual([])
  })
})

test.describe('Auth — signed-in user & the Chrome extension', () => {
  test.use({ storageState: storageState('owner') })

  test('redirects signed-in users away from /login to /library', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('/login')
    await expect(page).toHaveURL(/\/library$/)
    expect(errors).toEqual([])
  })

  test('top-bar extension button shows the connection, connects, then opens the side panel', async ({ page }) => {
    const errors = collectErrors(page)
    // Playwright's Chromium has no PaperPal extension: fake the part the page talks to
    // (chrome.runtime.sendMessage to the pinned id), keeping its token in sessionStorage. The
    // side-panel request is logged, and refused while `pp-e2e-refuse-panel` is set (an older
    // release, or Chrome refusing without a click).
    await page.addInitScript(() => {
      const KEY = 'pp-e2e-fake-extension-token'
      const runtime = {
        lastError: undefined as undefined | { message: string },
        sendMessage(_id: string, message: { type: string; token?: string; tokenPrefix?: string }, cb?: (r: unknown) => void) {
          const token = sessionStorage.getItem(KEY)
          let reply: unknown = { ok: false, error: 'Unknown external message type.' }
          if (message.type === 'PAPERPAL_EXTENSION_PING') reply = { ok: true, connected: Boolean(token) }
          if (message.type === 'PAPERPAL_EXTENSION_TOKEN' && message.token) {
            sessionStorage.setItem(KEY, message.token)
            reply = { ok: true }
          }
          if (message.type === 'PAPERPAL_EXTENSION_DISCONNECT') {
            if (!message.tokenPrefix || !token || token.startsWith(message.tokenPrefix)) sessionStorage.removeItem(KEY)
            reply = { ok: true }
          }
          if (message.type === 'PAPERPAL_OPEN_SIDE_PANEL') {
            const w = window as unknown as { __panelRequests?: number }
            w.__panelRequests = (w.__panelRequests ?? 0) + 1
            reply = sessionStorage.getItem('pp-e2e-refuse-panel')
              ? { ok: false, error: 'sidePanel.open() may only be called in response to a user gesture.' }
              : { ok: true }
          }
          setTimeout(() => cb?.(reply), 10)
        },
      }
      ;(window as unknown as { chrome: unknown }).chrome = { runtime }
    })

    const panelRequests = () =>
      page.evaluate(() => (window as unknown as { __panelRequests?: number }).__panelRequests ?? 0)

    await page.goto('/library')
    const button = page.getByTestId('extension-button')
    const popover = page.getByTestId('extension-popover')
    await expect(button).toHaveAttribute('data-extension-status', 'installed')
    await expect(button).toHaveAccessibleName(/connect it/i)
    // The sidebar no longer carries the extension link
    await expect(page.locator('[data-guide="library-extension"]')).toHaveCount(0)

    // Not connected yet: the puzzle opens a popover with one-click Connect; the token reaches the
    // (fake) extension, which then opens its side panel and the popover gets out of the way
    await button.click()
    await expect(popover).toHaveAttribute('data-view', 'connect')
    await popover.getByTestId('extension-connect').click()
    await expect(popover).toHaveCount(0)
    await expect(page.getByText(/extension connected/i)).toBeVisible()
    await expect.poll(panelRequests).toBe(1)
    await expect(button).toHaveAttribute('data-extension-status', 'connected')
    await expect(button).toHaveAccessibleName(/open side panel/i)
    await expect(page).toHaveURL(/\/library$/)

    // A reload asks the extension again rather than trusting memory
    await page.reload()
    await expect(button).toHaveAttribute('data-extension-status', 'connected')

    // Connected: a click asks the extension to open its side panel, with no popover (the
    // fake's counter started again with the reload)
    await button.click()
    await expect.poll(panelRequests).toBe(1)
    await expect(popover).toHaveCount(0)
    await expect(page.getByText(/open paperpal from chrome's toolbar/i)).toHaveCount(0)

    // Refused (older release / no gesture): a toast points at the toolbar icon and the settings
    await page.evaluate(() => sessionStorage.setItem('pp-e2e-refuse-panel', '1'))
    await button.click()
    await expect(page.getByText(/open paperpal from chrome's toolbar/i)).toBeVisible()
    await page.getByRole('button', { name: /extension settings/i }).click()

    // Settings → Extension: this browser is connected, and revoking the connection disconnects
    // the extension; the button follows
    const settings = page.getByRole('dialog', { name: 'Settings' })
    await expect(settings.getByRole('tab', { name: 'Extension' })).toHaveAttribute('aria-selected', 'true')
    await expect(settings.getByTestId('extension-browser-status')).toHaveAttribute('data-extension-status', 'connected')
    await expect(settings.getByText(/active connections/i)).toContainText('(1)')
    await settings.getByRole('button', { name: /revoke/i }).first().click()
    await expect(settings.getByText(/active connections/i)).toContainText('(0)')
    await expect(settings.getByTestId('extension-browser-status')).toHaveAttribute('data-extension-status', 'installed')
    await page.keyboard.press('Escape')
    await expect(button).toHaveAttribute('data-extension-status', 'installed')

    // The extension's own link: /connect-extension lands on the library with the popover open.
    // Connecting while Chrome refuses the panel leaves the popover open on Open side panel.
    await page.goto('/connect-extension')
    await expect(page).toHaveURL(/\/library$/)
    await expect(popover).toHaveAttribute('data-view', 'connect')
    await popover.getByTestId('extension-connect').click()
    await expect(popover).toHaveAttribute('data-view', 'connected')
    await expect(popover).toContainText(/connected as/i)
    await expect(popover.getByTestId('extension-open-panel')).toBeVisible()
    await page.keyboard.press('Escape')

    // Phones: no extension button (the extension runs in desktop Chrome); the link opens
    // Settings → Extension instead
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(button).toHaveCount(0)
    await page.goto('/connect-extension')
    await expect(page).toHaveURL(/\/library$/)
    await expect(settings.getByRole('tab', { name: 'Extension' })).toHaveAttribute('aria-selected', 'true')

    // Disconnect all clears the account's connections (and leaves none for the next test)
    await expect(settings.getByText(/active connections/i)).toContainText('(1)')
    await settings.getByRole('button', { name: /disconnect all/i }).click()
    await expect(settings.getByText(/active connections/i)).toContainText('(0)')

    expect(errors).toEqual([])
  })

  test('without the extension: install steps, then a one-time token in Settings, listed and revoked', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('/connect-extension')
    await expect(page).toHaveURL(/\/library$/)

    // No extension in this browser: the popover shows where to get it
    const popover = page.getByTestId('extension-popover')
    await expect(popover).toHaveAttribute('data-view', 'install')
    await expect(popover.getByTestId('install-extension-card')).toContainText(/chrome:\/\/extensions/i)
    await expect(popover.getByTestId('install-extension-download')).toHaveAttribute('target', '_blank')
    await popover.getByTestId('extension-manage').click()

    const settings = page.getByRole('dialog', { name: 'Settings' })
    await expect(settings.getByTestId('extension-browser-status')).toContainText(/not installed in this browser/i)
    await expect(settings.getByText(/active connections/i)).toContainText('(0)')

    // Mint a one-time token for another browser
    await settings.getByRole('button', { name: /create a one-time token/i }).click()
    await expect(settings.getByTestId('manual-token').locator('code')).toContainText(/^pp_ext_/)
    await expect(settings.getByText(/active connections/i)).toContainText('(1)')

    // Revoke it
    await settings.getByRole('button', { name: /revoke/i }).first().click()
    await expect(settings.getByText(/active connections/i)).toContainText('(0)')
    await expect(settings.getByText(/no active extension connections/i)).toBeVisible()

    expect(errors).toEqual([])
  })
})
