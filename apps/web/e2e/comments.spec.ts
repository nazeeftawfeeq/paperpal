/**
 * Phase 7 — Comments panel & anchored discussion threads (specs/viewer.md Phase 7):
 * - threads anchored to annotations, replies, inline edit, delete;
 * - resolve and reopen, Open/Resolved/All filter and search;
 * - unread dots on the right rail and thread cards, clearing on view or Mark all read,
 *   and live updates on poll;
 * - role checks (owner, commenter, viewer read-only);
 * - phone bottom-sheet layout;
 * - human chat endpoint removed (404).
 */
import { expect, test, type Page } from '@playwright/test'
import { API_BASE, apiAs, collectErrors, openDocument, seed, storageState } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

interface AnnotationRow {
  id: number
  client_id: string
  comment: string
  resolved_at: string | null
  comments: Array<{ id: number; body: string; edited_at: string | null; user: { username: string } }>
}

async function openTextDoc(page: Page, role: 'owner' | 'commenter' | 'viewer' = 'owner') {
  await apiAs(role, 'PUT', `/library/documents/${seed().documents.text}/reading-state/`, FRESH)
  await openDocument(page, seed().documents.text)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

async function seededAnnotation(role: 'owner' | 'commenter' | 'viewer' = 'owner'): Promise<AnnotationRow> {
  const { data } = await apiAs<AnnotationRow[]>(role, 'GET', `/library/annotations/?document_id=${seed().documents.text}`)
  const found = data.find((r) => r.client_id === seed().annotations.commenter_highlight)
  if (!found) throw new Error('Seeded commenter highlight not found')
  return found
}

const rail = (page: Page) => page.getByRole('navigation', { name: 'Side panels' })
const commentsPanel = (page: Page) => page.getByRole('complementary', { name: 'Comments' })

test.describe('comments, as the owner', () => {
  test.use({ storageState: storageState('owner') })

  test('unread dots, replies, edit, delete, resolve/reopen, filter and search', async ({ page }) => {
    const errors = collectErrors(page)
    const seeded = await seededAnnotation('owner')

    // Ensure clean state on the seeded annotation before starting.
    for (const c of seeded.comments) {
      await apiAs('owner', 'DELETE', `/library/annotations/${seeded.id}/comments/${c.id}/`)
    }
    if (seeded.resolved_at) {
      await apiAs('owner', 'POST', `/library/annotations/${seeded.id}/resolve/`, { resolved: false })
    }

    try {
      await openTextDoc(page, 'owner')

      // Legacy human chat API is gone (check from Node so Chromium doesn't log a 404 console error).
      const legacy = await fetch(`${API_BASE}/library/chat-messages/`)
      expect(legacy.status).toBe(404)

      // The commenter's seeded highlight has a comment -> owner sees an unread dot on the Comments rail icon.
      const commentsBtn = rail(page).getByRole('button', { name: 'Comments' })
      await expect(commentsBtn.getByTestId('comments-rail-unread')).toBeVisible()

      // Open Comments panel (via Alt+C shortcut).
      await page.keyboard.press('Alt+c')
      await expect(commentsPanel(page)).toBeVisible()

      const card = commentsPanel(page).locator(`[data-thread-id="${seeded.client_id}"]`)
      await expect(card).toBeVisible()
      await expect(card).toContainText('seeded by the commenter')
      await expect(card).toContainText('Seeded comment')
      await expect(card.getByTestId('unread-dot')).toBeVisible()

      // Clicking the thread marks it read and clears the unread dot on both the card and rail.
      await card.getByRole('button', { name: /Highlight.*p\. 1/ }).click()
      await expect(card.getByTestId('unread-dot')).toHaveCount(0)
      await expect(commentsBtn.getByTestId('comments-rail-unread')).toHaveCount(0)

      // Owner posts a reply.
      const replyBox = card.getByRole('textbox')
      await replyBox.fill('Owner first reply')
      await replyBox.press('Enter')
      await expect(card).toContainText('Owner first reply')

      // Owner edits their own reply -> "(edited)" appears and persists across reload.
      const ownerReply = card.locator('[data-comment-id]').last()
      await ownerReply.getByRole('button', { name: 'Edit reply' }).click()
      const editBox = ownerReply.getByRole('textbox', { name: 'Edit reply' })
      await editBox.fill('Owner edited reply')
      await ownerReply.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(ownerReply).toContainText('Owner edited reply')
      await expect(ownerReply).toContainText('(edited)')

      // Commenter posts a reply from their session -> polling brings it in AND restores the unread dot!
      const created = await apiAs<{ id: number }>(
        'commenter',
        'POST',
        `/library/annotations/${seeded.id}/comments/`,
        { body: 'Commenter follow-up note' },
      )
      expect(created.status).toBe(201)

      await page.evaluate(() => (window as unknown as { __ppTest: { poll: () => Promise<void> } }).__ppTest.poll())
      await expect(card).toContainText('Commenter follow-up note')
      await expect(card.getByTestId('unread-dot')).toBeVisible()
      await expect(commentsBtn.getByTestId('comments-rail-unread')).toBeVisible()

      // Mark all read clears the unread dots.
      await commentsPanel(page).getByRole('button', { name: 'Mark all read' }).click()
      await expect(card.getByTestId('unread-dot')).toHaveCount(0)
      await expect(commentsBtn.getByTestId('comments-rail-unread')).toHaveCount(0)

      // Owner cannot edit commenter's reply (no Edit button), but CAN delete it.
      const commReply = card.locator(`[data-comment-id="${created.data.id}"]`)
      await expect(commReply.getByRole('button', { name: 'Edit reply' })).toHaveCount(0)
      await commReply.getByRole('button', { name: 'Delete reply' }).click()
      await expect(commReply).toHaveCount(0)

      // Search filters by reply text.
      const search = commentsPanel(page).getByRole('searchbox', { name: 'Search comments' })
      await search.fill('nonexistent-xyz')
      await expect(commentsPanel(page)).toContainText('No matching comments')
      await search.fill('edited reply')
      await expect(card).toBeVisible()
      await commentsPanel(page).getByRole('button', { name: 'Clear comment search' }).click()

      // Resolve moves the thread out of Open into Resolved.
      await card.getByRole('button', { name: 'Resolve thread' }).click()
      await expect(card).toHaveCount(0)

      await commentsPanel(page).getByRole('radio', { name: /Resolved/ }).click()
      await expect(card).toBeVisible()
      await expect(card).toContainText('Resolved by Owner')

      // Reload preserves the edited reply and resolved state.
      await openTextDoc(page, 'owner')
      await commentsPanel(page).getByRole('radio', { name: /Resolved/ }).click()
      await expect(card).toContainText('Owner edited reply')
      await expect(card).toContainText('Resolved by Owner')

      // Reopen puts it back into Open, then delete owner's reply via UI.
      await card.getByRole('button', { name: 'Reopen thread' }).click()
      await commentsPanel(page).getByRole('radio', { name: /Open/ }).click()
      await expect(card).toBeVisible()
      await card.locator('[data-comment-id]').first().getByRole('button', { name: 'Delete reply' }).click()
      await expect(card.locator('[data-comment-id]')).toHaveCount(0)
    } finally {
      const latest = await seededAnnotation('owner')
      for (const c of latest.comments) {
        await apiAs('owner', 'DELETE', `/library/annotations/${latest.id}/comments/${c.id}/`)
      }
      if (latest.resolved_at) {
        await apiAs('owner', 'POST', `/library/annotations/${latest.id}/resolve/`, { resolved: false })
      }
    }

    expect(errors).toEqual([])
  })
})

test.describe('comments, as a commenter', () => {
  test.use({ storageState: storageState('commenter') })

  test('commenter replies, edits own, cannot edit or delete owner replies', async ({ page }) => {
    const errors = collectErrors(page)
    const seeded = await seededAnnotation('owner')

    // Seed an owner reply to verify commenter permissions.
    const ownerMsg = await apiAs<{ id: number }>(
      'owner',
      'POST',
      `/library/annotations/${seeded.id}/comments/`,
      { body: 'Owner question for reviewer' },
    )
    expect(ownerMsg.status).toBe(201)

    try {
      await openTextDoc(page, 'commenter')
      await rail(page).getByRole('button', { name: 'Comments' }).click()

      const card = commentsPanel(page).locator(`[data-thread-id="${seeded.client_id}"]`)
      const ownerReply = card.locator(`[data-comment-id="${ownerMsg.data.id}"]`)
      await expect(ownerReply).toContainText('Owner question for reviewer')
      await expect(ownerReply.getByRole('button', { name: 'Edit reply' })).toHaveCount(0)
      await expect(ownerReply.getByRole('button', { name: 'Delete reply' })).toHaveCount(0)

      // Commenter replies, edits and deletes their own reply.
      const replyBox = card.getByRole('textbox')
      await replyBox.fill('Commenter answer')
      await card.getByRole('button', { name: 'Send reply' }).click()
      const myReply = card.locator('[data-comment-id]').last()
      await expect(myReply).toContainText('Commenter answer')
      await expect(myReply.getByRole('button', { name: 'Edit reply' })).toBeVisible()
      await myReply.getByRole('button', { name: 'Delete reply' }).click()
      await expect(card).not.toContainText('Commenter answer')
    } finally {
      await apiAs('owner', 'DELETE', `/library/annotations/${seeded.id}/comments/${ownerMsg.data.id}/`)
    }

    expect(errors).toEqual([])
  })
})

test.describe('comments, as a viewer', () => {
  test.use({ storageState: storageState('viewer') })

  test('viewer reads threads but cannot reply, edit, delete or resolve', async ({ page }) => {
    const errors = collectErrors(page)
    const seeded = await seededAnnotation('owner')

    const ownerMsg = await apiAs<{ id: number }>(
      'owner',
      'POST',
      `/library/annotations/${seeded.id}/comments/`,
      { body: 'Visible to viewer only' },
    )
    expect(ownerMsg.status).toBe(201)

    try {
      await openTextDoc(page, 'viewer')
      await rail(page).getByRole('button', { name: 'Comments' }).click()

      const card = commentsPanel(page).locator(`[data-thread-id="${seeded.client_id}"]`)
      await expect(card).toContainText('Seeded comment')
      await expect(card).toContainText('Visible to viewer only')
      await expect(card.getByRole('textbox')).toHaveCount(0)
      await expect(card.getByRole('button', { name: /Resolve|Reopen/ })).toHaveCount(0)
      await expect(card.getByRole('button', { name: /Edit reply|Delete reply/ })).toHaveCount(0)
      await expect(commentsPanel(page)).toContainText('View-only access')
    } finally {
      await apiAs('owner', 'DELETE', `/library/annotations/${seeded.id}/comments/${ownerMsg.data.id}/`)
    }

    expect(errors).toEqual([])
  })
})

test.describe('comments on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('phone sheet shows Comments tab with unread dot and fits without overflow', async ({ page }) => {
    const errors = collectErrors(page)
    const seeded = await seededAnnotation('owner')

    await openTextDoc(page, 'owner')
    const panelsBtn = page.locator('[data-topbar]').getByRole('button', { name: 'Workspace panels' })
    await expect(panelsBtn.getByTestId('phone-panels-unread')).toBeVisible()
    await panelsBtn.tap()
    await expect(panelsBtn.getByTestId('phone-panels-unread')).toHaveCount(0)
    const sheet = page.getByRole('region', { name: 'Side panel' })
    const tabList = sheet.getByRole('tablist')
    const overflow = await tabList.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
    expect(overflow).toBe(false)

    const commentsTab = sheet.getByRole('tab', { name: 'Comments' })
    await expect(commentsTab.getByTestId('comments-tab-unread')).toBeVisible()
    await commentsTab.tap()

    const card = sheet.locator(`[data-thread-id="${seeded.client_id}"]`)
    await expect(card).toBeVisible()
    await expect(card).toContainText('Seeded comment')
    expect(errors).toEqual([])
  })
})
