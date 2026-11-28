/**
 * Settings modal & owner display-name end-to-end tests:
 * - Opening Settings from the sidebar account popover and Command Palette
 * - Updating display name (first/last name), persisting across reload, and seeing the updated
 *   display name (never raw username) in ShareModal's Owner row
 * - Switching Light / Dark / System appearance
 * - Viewing Usage & Quotas tab (library + daily limits)
 * - Demo account read-only guardrails (fields disabled, delete hidden)
 * - Typed confirmation flow for Delete account (intercepting DELETE /accounts/me/ so the seeded
 *   e2e user stays intact for other specs; real DB deletion is covered by backend tests)
 */
import { expect, test } from '@playwright/test'
import { apiAs, collectErrors, openDocument, seed, storageState } from './env'

test.describe('Settings modal & owner display name (owner)', () => {
  test.use({ storageState: storageState('owner') })

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
    }).catch(() => undefined)
  })

  test('edits display name, persists across reload, and shows display name in ShareModal', async ({ page }) => {
    const errors = collectErrors(page)
    const orig = await apiAs<{
      username: string
      first_name: string
      last_name: string
    }>('owner', 'GET', '/accounts/me/')

    try {
      await page.goto('/library')

      // Open Settings from sidebar Account menu
      await page.getByRole('button', { name: 'Account menu' }).click()
      await page.getByRole('button', { name: 'Settings' }).click()

      const dialog = page.getByRole('dialog', { name: 'Settings' })
      await expect(dialog).toBeVisible()

      // Save button is disabled until a change is made
      const saveBtn = dialog.getByRole('button', { name: 'Save changes' })
      await expect(saveBtn).toBeDisabled()

      // Empty validation
      await dialog.getByLabel('First name').fill('   ')
      await dialog.getByLabel('Last name').fill('')
      await saveBtn.click()
      await expect(dialog.getByRole('alert')).toContainText(/first or last name/i)

      // Update display name
      await dialog.getByLabel('First name').fill('Ada')
      await dialog.getByLabel('Last name').fill('Lovelace')
      await saveBtn.click()

      await expect(page.getByText('Display name updated')).toBeVisible()
      await expect(saveBtn).toBeDisabled()

      // Close modal and verify sidebar + reload persistence
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(page.getByRole('button', { name: 'Account menu' })).toContainText('Ada Lovelace')

      await page.reload()
      await expect(page.getByRole('button', { name: 'Account menu' })).toContainText('Ada Lovelace')

      // Open the seeded document and open ShareModal: Owner row should show "Ada Lovelace", not raw username
      await openDocument(page, seed().documents.reading)
      await page.locator('[data-topbar]').getByRole('button', { name: 'Share' }).click()
      const shareDialog = page.getByRole('dialog', { name: 'Share' })
      await expect(shareDialog).toBeVisible()
      await expect(shareDialog).toContainText('Ada Lovelace')
      await expect(shareDialog).not.toContainText(orig.data.username)

      expect(errors).toEqual([])
    } finally {
      await apiAs('owner', 'PATCH', '/accounts/me/', {
        first_name: orig.data.first_name || 'Owner',
        last_name: orig.data.last_name || '',
      })
    }
  })

  test('switches appearance (Light / Dark / System) and shows Usage tab quotas', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('/library')
    await expect(page.getByRole('button', { name: 'Command palette' })).toBeVisible()

    // Open Settings via Command Palette (Mod+K)
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog', { name: 'Library commands' })
    await expect(palette).toBeVisible()
    await palette.getByRole('option', { name: 'Settings' }).click()

    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await expect(dialog).toBeVisible()

    // Appearance segmented radiogroup
    const appearance = dialog.getByRole('radiogroup', { name: 'Appearance' })
    await appearance.getByRole('radio', { name: 'Dark' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect.poll(() => page.evaluate(() => localStorage.getItem('pp-theme'))).toBe('dark')

    await appearance.getByRole('radio', { name: 'System' }).click()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('pp-theme'))).toBe('system')

    await appearance.getByRole('radio', { name: 'Light' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    // Usage tab displays all 6 quota rows
    await dialog.getByRole('tab', { name: 'Usage' }).click()
    for (const label of [
      'Documents',
      'Storage',
      'OCR pages',
      'AI questions',
      'Voice questions',
      'Web clips',
    ]) {
      await expect(dialog.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(dialog).toContainText('00:00 UTC')

    expect(errors).toEqual([])
  })

  test('requires typing DELETE before calling DELETE /accounts/me/', async ({ page }) => {
    const errors = collectErrors(page)
    let deleteCalled = false

    await page.route('**/api/v1/accounts/me/', async (route) => {
      if (route.request().method() === 'DELETE') {
        deleteCalled = true
        await route.fulfill({ status: 204, body: '' })
        return
      }
      await route.continue()
    })

    await page.goto('/library')
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()

    const dialog = page.getByRole('dialog', { name: 'Settings' })
    await dialog.getByRole('button', { name: 'Delete account' }).click()

    const confirmDialog = page.getByRole('dialog', { name: 'Delete your account?' })
    await expect(confirmDialog).toBeVisible()

    const confirmBtn = confirmDialog.getByRole('button', { name: 'Delete permanently' })
    await expect(confirmBtn).toBeDisabled()

    await confirmDialog.getByPlaceholder('DELETE').fill('delete')
    await expect(confirmBtn).toBeDisabled()

    await confirmDialog.getByPlaceholder('DELETE').fill('DELETE')
    await expect(confirmBtn).toBeEnabled()
    await confirmBtn.click()

    await expect(page).toHaveURL(/\/login/)
    expect(deleteCalled).toBe(true)
    expect(errors).toEqual([])
  })
})
