/**
 * Phase 1 UI revamp end-to-end verification (specs/ui-revamp.md Phase 1):
 * - Global Light/Dark ThemeProvider shared across Library & Viewer, with Sepia staying Viewer-only
 * - Global Sonner <Toaster /> mounted once at app root
 * - Redesigned CitationsModal (segmented tabs, instant switching, BibTeX monospace, owner-only metadata PATCH)
 * - Redesigned ShareModal (exact-email invite, role switch, ConfirmDialog removal — zero window.confirm)
 * - Shared InputDialog (New folder, Rename) & MoveModal (inline + New folder — zero window.prompt)
 */
import { expect, test, type Page } from '@playwright/test'
import { apiAs, collectErrors, openDocument, seed, storageState } from './env'

const openReading = (page: Page) => openDocument(page, seed().documents.reading)

test.describe('Phase 1 — Global theme, toasts, and migrated dialogs (owner)', () => {
  test.use({ storageState: storageState('owner') })

  test.afterEach(async ({ page }) => {
    await page.evaluate(() => {
      localStorage.setItem('pp-theme', 'light')
      localStorage.setItem('pp-viewer-theme', 'light')
    }).catch(() => undefined)
  })

  test('Light/Dark persists across Library and Viewer while Sepia stays Viewer-only', async ({ page }) => {
    const errors = collectErrors(page)
    await page.goto('/library')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    // Toggle Dark mode from Library account menu
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: 'Dark mode' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark')

    // Viewer inherits global Dark mode
    await openReading(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // Switch Viewer to Sepia via ⋯ → Theme → Sepia
    await page.locator('[data-topbar]').getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: /^Theme/ }).hover()
    await page.getByRole('menuitemradio', { name: 'Sepia' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')

    // Leaving Viewer restores global Dark mode in Library (Sepia never leaks)
    await page.locator('[data-topbar]').getByRole('link', { name: /back/i }).click()
    await expect(page).toHaveURL(/\/library/)
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

    // Switch back to Light mode
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('button', { name: 'Light mode' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    expect(errors).toEqual([])
  })

  test('CitationsModal switches all 6 styles cleanly and saves owner metadata edits', async ({ page }) => {
    const errors = collectErrors(page)
    const docId = seed().documents.reading

    // Remember original metadata so we leave the seeded doc clean
    const orig = await apiAs<{
      extracted_title: string
      author: string
      publication_year: number | null
      doi: string
      journal: string
    }>('owner', 'GET', `/library/documents/${docId}/`)

    try {
      await openReading(page)

      await page.locator('[data-topbar]').getByRole('button', { name: 'More' }).click()
      await page.getByRole('menuitem', { name: /^Cite/ }).click()

      const dialog = page.getByRole('dialog', { name: 'Cite' })
      await expect(dialog).toBeVisible()

      // Segmented tabs switch across all 6 styles
      for (const label of ['APA', 'MLA', 'Chicago', 'IEEE', 'Harvard', 'BibTeX']) {
        await dialog.getByRole('tab', { name: label, exact: true }).click()
        await expect(dialog.getByRole('tab', { name: label, exact: true })).toHaveAttribute('data-state', 'active')
      }
      // BibTeX renders inside monospace <pre>
      await expect(dialog.locator('pre')).toContainText('@')

      // Expand owner-only Edit metadata section, update fields, and save
      await dialog.getByRole('button', { name: /edit metadata/i }).click()
      await dialog.getByLabel('Title').fill('Phase One Test Paper')
      await dialog.getByLabel('Authors').fill('Ada Lovelace, Grace Hopper')
      await dialog.getByLabel('Year').fill('2024')
      await dialog.getByLabel('Journal / Venue').fill('Journal of Testing')
      await dialog.getByLabel('DOI').fill('https://doi.org/10.1234/phase1.test')
      await dialog.getByRole('button', { name: 'Save metadata' }).click()

      // Sonner toast confirms save and BibTeX updates with normalized DOI + authors
      await expect(page.getByText('Metadata updated')).toBeVisible()
      await expect(dialog.locator('pre')).toContainText('10.1234/phase1.test')
      await expect(dialog.locator('pre')).toContainText('Ada Lovelace and Grace Hopper')

      // APA tab reflects edited metadata in prose (<p>, not <pre>)
      await dialog.getByRole('tab', { name: 'APA', exact: true }).click()
      await expect(dialog.locator('pre')).toHaveCount(0)
      await expect(dialog).toContainText('Lovelace, A., & Hopper, G. (2024).')
      await expect(dialog).toContainText('Phase One Test Paper')

      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      expect(errors).toEqual([])
    } finally {
      await apiAs('owner', 'PATCH', `/library/documents/${docId}/`, {
        extracted_title: orig.data.extracted_title ?? '',
        author: orig.data.author ?? '',
        publication_year: orig.data.publication_year ?? null,
        doi: orig.data.doi ?? '',
        journal: orig.data.journal ?? '',
      })
    }
  })

  test('ShareModal uses exact-email invite and ConfirmDialog instead of window.confirm', async ({ page }) => {
    const errors = collectErrors(page)
    let nativeDialogFired = false
    page.on('dialog', async (d) => {
      nativeDialogFired = true
      await d.dismiss()
    })

    await openReading(page)
    await page.locator('[data-topbar]').getByRole('button', { name: 'Share', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Share' })
    await expect(dialog).toBeVisible()

    // Exact-email lookup shows clear inline error for unknown email
    const emailInput = dialog.getByLabel("Collaborator's exact email")
    await emailInput.fill('nobody-at-all@example.invalid')
    await dialog.getByRole('button', { name: 'Invite' }).click()
    await expect(dialog.getByRole('alert')).toContainText(/no paperpal account found/i)

    // Clicking remove opens shadcn ConfirmDialog (no native browser confirm)
    await dialog.getByRole('button', { name: /remove .* access/i }).first().click()
    const confirm = page.getByRole('dialog', { name: 'Remove access' })
    await expect(confirm).toBeVisible()
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await expect(confirm).toBeHidden()
    expect(nativeDialogFired).toBe(false)

    await dialog.getByRole('button', { name: 'Done' }).click()
    await expect(dialog).toBeHidden()
    expect(errors).toEqual([])
  })

  test('Library New Folder uses InputDialog and shows Sonner toast without window.prompt', async ({ page }) => {
    const errors = collectErrors(page)
    let nativeDialogFired = false
    page.on('dialog', async (d) => {
      nativeDialogFired = true
      await d.dismiss()
    })

    const folderName = `P1 Test Folder ${Date.now()}`
    let createdFolderId: number | null = null

    try {
      await page.goto('/library')
      await page.getByRole('button', { name: /add new/i }).click()
      await page.getByRole('menuitem', { name: /new folder/i }).click()

      const dialog = page.getByRole('dialog', { name: 'New folder' })
      await expect(dialog).toBeVisible()
      await dialog.getByPlaceholder('Folder name').fill(folderName)
      await dialog.getByRole('button', { name: 'Create' }).click()

      await expect(dialog).toBeHidden()
      await expect(page.getByText(`Created folder "${folderName}"`)).toBeVisible()
      await expect(page.getByText(folderName).first()).toBeVisible()
      expect(nativeDialogFired).toBe(false)

      // Locate created folder via API so we can delete it cleanly
      const list = await apiAs<Array<{ id: number; name: string }>>('owner', 'GET', '/library/folders/?parent=null')
      createdFolderId = list.data.find((f) => f.name === folderName)?.id ?? null
      expect(createdFolderId).not.toBeNull()
      expect(errors).toEqual([])
    } finally {
      if (createdFolderId !== null) {
        await apiAs('owner', 'DELETE', `/library/folders/${createdFolderId}/`)
      }
    }
  })
})

test.describe('Phase 1 — Viewer role restrictions', () => {
  test.use({ storageState: storageState('viewer') })

  test('viewer cannot edit citation metadata or invite collaborators', async ({ page }) => {
    const errors = collectErrors(page)
    await openReading(page)

    // Cite dialog hides Edit metadata for non-owners
    await page.locator('[data-topbar]').getByRole('button', { name: 'More' }).click()
    await page.getByRole('menuitem', { name: /^Cite/ }).click()
    const citeDialog = page.getByRole('dialog', { name: 'Cite' })
    await expect(citeDialog).toBeVisible()
    await expect(citeDialog.getByRole('button', { name: /edit metadata/i })).toHaveCount(0)
    await page.keyboard.press('Escape')

    // Shared with you dialog is read-only
    await page.locator('[data-topbar]').getByRole('button', { name: 'Shared with you' }).click()
    const shareDialog = page.getByRole('dialog', { name: 'Shared with' })
    await expect(shareDialog).toBeVisible()
    await expect(shareDialog.getByLabel("Collaborator's exact email")).toHaveCount(0)
    await shareDialog.getByRole('button', { name: 'Done' }).click()

    expect(errors).toEqual([])
  })
})
