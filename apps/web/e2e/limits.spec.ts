/**
 * AI cost limits in the viewer's AI tab (specs/ai-cost-limits.md, library/quotas.py):
 * - the composer says how many questions are left today (GET /accounts/usage/)
 * - a refused question (HTTP 429) shows the server's message, and the tab then says why it's paused
 * - while AI is paused site-wide (kill switch or daily budget) nothing can be asked
 *
 * The usage endpoint and ask_ai are stubbed with `page.route`, so these tests spend no AI money.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, openDocument, seed, storageState } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

type Usage = ReturnType<typeof usage>

function usage({ used = 12, limit = 30, ai = true, message = null as string | null } = {}) {
  const quota = (u: number, l: number) => ({ used: u, limit: l, remaining: Math.max(0, l - u), period: 'day' })
  return {
    date: '2026-11-28',
    resets_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
    exempt: false,
    shared_pool: false,
    ai: { enabled: ai, reason: ai ? null : 'budget', message: ai ? null : message },
    uploads: { enabled: true, reason: null, message: null },
    quotas: {
      ai_questions: quota(used, limit),
      voice: quota(0, 15),
      clips: quota(0, 10),
      documents: { ...quota(3, 15), period: 'total' },
      storage: { ...quota(1000, 100 * 1024 * 1024), period: 'total', unit: 'bytes' },
      ocr_pages: { ...quota(0, 100), period: 'total' },
    },
    limits: { max_upload_mb: 20, max_bulk_files: 20, max_bulk_mb: 90, max_pages_per_doc: 60, max_query_chars: 1000, max_voice_seconds: 30, max_voice_mb: 1 },
  }
}

/** Answer GET /accounts/usage/ with what `current()` returns at the time. */
async function stubUsage(page: Page, current: () => Usage) {
  let calls = 0
  await page.route('**/accounts/usage/', (route: Route) => {
    calls += 1
    return route.fulfill({ json: current() })
  })
  return () => calls
}

async function open(page: Page) {
  const id = seed().documents.reading
  const { status } = await apiAs('owner', 'PUT', `/library/documents/${id}/reading-state/`, FRESH)
  expect(status).toBe(200)
  await page.route('**/library/ai-conversations/?document=*', (route: Route) => route.fulfill({ json: [] }))
  await openDocument(page, id)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
  await page.getByRole('navigation', { name: 'Side panels' }).getByRole('button', { name: 'Ask PaperPal' }).click()
}

const aiPanel = (page: Page) => page.getByRole('complementary', { name: 'Ask PaperPal' })
const composer = (page: Page) => aiPanel(page).getByRole('textbox', { name: 'Ask about this paper…' })

test.describe('AI limits in the viewer', () => {
  test.use({ storageState: storageState('owner') })

  test('the composer says how many questions are left today', async ({ page }) => {
    await stubUsage(page, () => usage({ used: 12, limit: 30 }))
    await open(page)
    await expect(aiPanel(page)).toContainText('18 of 30 questions left today')
    await expect(composer(page)).toBeEnabled()
    await expect(aiPanel(page).getByTestId('ai-paused')).toHaveCount(0)
  })

  test('a refused question shows the server message, then the tab says it is paused', async ({ page }) => {
    const QUOTA_MESSAGE = "You've used all 30 of today's AI questions. They reset at 00:00 UTC."
    let used = 29
    const usageCalls = await stubUsage(page, () => usage({ used }))
    let asked = 0
    await page.route('**/library/ai-conversations/ask_ai/', (route: Route) => {
      asked += 1
      used = 30 // another tab used the last question meanwhile
      return route.fulfill({ status: 429, json: { detail: QUOTA_MESSAGE, code: 'quota_exceeded', quota: 'ai_questions' } })
    })
    await open(page)
    await expect(aiPanel(page)).toContainText('1 of 30 questions left today')
    const callsBefore = usageCalls()

    await aiPanel(page).getByRole('button', { name: 'What are the key findings?' }).click()
    await expect(aiPanel(page).getByRole('alert')).toContainText(QUOTA_MESSAGE)
    expect(asked).toBe(1)

    // The usage is fetched again after the question, and asking is now paused.
    await expect.poll(usageCalls).toBeGreaterThan(callsBefore)
    await expect(aiPanel(page).getByTestId('ai-paused')).toContainText("used all 30 of today's questions")
    await expect(composer(page)).toBeDisabled()
    await expect(aiPanel(page).getByRole('button', { name: 'Summarise this paper' })).toBeDisabled()
  })

  test('while AI is paused site-wide nothing can be asked', async ({ page }) => {
    const PAUSED = "PaperPal's AI has reached today's spending limit and is paused until 00:00 UTC. Reading, annotating and uploading still work."
    await stubUsage(page, () => usage({ ai: false, message: PAUSED }))
    let asked = 0
    await page.route('**/library/ai-conversations/ask_ai/', (route: Route) => {
      asked += 1
      return route.abort()
    })
    await open(page)
    await expect(aiPanel(page).getByTestId('ai-paused')).toContainText('spending limit')
    await expect(composer(page)).toBeDisabled()
    await expect(aiPanel(page).getByRole('button', { name: 'What method does it use?' })).toBeDisabled()

    // Voice is aria-disabled (not disabled), so a click says why instead of recording.
    const voice = aiPanel(page).getByRole('button', { name: 'Ask by voice' })
    await expect(voice).toHaveAttribute('aria-disabled', 'true')
    await voice.click({ force: true })
    await expect(page.locator('[data-sonner-toast]')).toContainText('spending limit')
    expect(asked).toBe(0)
  })
})
