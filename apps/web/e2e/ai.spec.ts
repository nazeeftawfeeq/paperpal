/**
 * Phase 6 — AI in the viewer (specs/viewer.md):
 * - SSE streaming answers rendered token-by-token (with Stop generating)
 * - Selection actions: Ask, Explain, Define (using `key_terms`), Summarise this page
 * - "Save to notebook" on AI answers with clickable citation cards
 * - Voice questions (`VoiceButton`) inside the AI tab's composer (record, cancel, transcribe)
 * - Phone layout (390×844)
 *
 * Every AI and voice request is stubbed with `page.route`, so these tests spend no AI money.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { apiAs, collectErrors, firstPage, openDocument, seed, shownPage, storageState, type Role } from './env'

const FRESH = { page_index: 0, position_x: 0, position_y: 0, zoom: 1, zoom_mode: 'automatic', rotation: 0 }

// Lines 5 and 6 of page 3 of the seeded reading PDF (contains "zebrafish").
const PAGE3_EXCERPT =
  '5. gradient baseline corpus zebrafish retrieval attention transformer embedding gradient baseline ' +
  '6. baseline corpus token retrieval attention transformer embedding gradient baseline corpus'

const SOURCES = [
  { index: 1, page: 3, text: PAGE3_EXCERPT },
  { index: 2, page: 5, text: 'words that do not appear on page five so the page flashes' },
]

interface AskBody {
  document_id: number
  query: string
  quote?: string
  quote_page?: number
  page_number?: number
  include_library?: boolean
  stream?: boolean
}

function sseBody(events: Array<{ event: string; data: unknown }>): string {
  return events.map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
}

async function open(page: Page, role: Role = 'owner') {
  const id = seed().documents.reading
  const { status } = await apiAs(role, 'PUT', `/library/documents/${id}/reading-state/`, FRESH)
  expect(status).toBe(200)
  await openDocument(page, id)
  await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
}

async function stubSSE(page: Page, chunks: string[] = ['The paper reports **two findings**:\n\n- Zebrafish appear early [1].\n- ', 'The baseline holds up [2]. Ignored [9].']) {
  const asked: AskBody[] = []
  await page.route('**/library/ai-conversations/?document=*', (route: Route) => route.fulfill({ json: [] }))
  await page.route('**/library/ai-conversations/ask_ai/', async (route: Route) => {
    const body = route.request().postDataJSON() as AskBody
    asked.push(body)
    const fullText = chunks.join('')
    const conversation = {
      id: 2000 + asked.length,
      user: { id: 1, username: 'e2e_owner', first_name: 'Owner', last_name: '' },
      document: body.document_id,
      user_question: body.query,
      ai_response: fullText,
      page_reference: body.page_number ?? null,
      cited_text: body.quote ?? '',
      sources: SOURCES,
      ai_model: 'stub-stream',
      token_count: 42,
      created_at: new Date().toISOString(),
    }
    const payload = sseBody([
      { event: 'sources', data: { sources: SOURCES } },
      ...chunks.map((text) => ({ event: 'delta', data: { text } })),
      { event: 'done', data: { conversation } },
    ])
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream; charset=utf-8',
      body: payload,
    })
  })
  return asked
}

async function selectLine10(page: Page) {
  const { at } = await firstPage(page)
  const a = at(74, 241)
  const b = at(298, 241)
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 6 })
  await page.mouse.up()
}

const rail = (page: Page) => page.getByRole('navigation', { name: 'Side panels' })
const aiPanel = (page: Page) => page.getByRole('complementary', { name: 'Ask PaperPal' })
const notesPanel = (page: Page) => page.getByRole('complementary', { name: 'Notes' })

test.describe('Phase 6 — AI in the viewer', () => {
  test.use({ storageState: storageState('owner') })

  test('streams SSE answers with inline citations and saves them to the notebook with clickable source jumps', async ({ page }) => {
    const errors = collectErrors(page)
    const id = seed().documents.reading
    // Start with a clean notebook for this document.
    await apiAs('owner', 'PUT', `/library/documents/${id}/note/`, {
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })

    const asked = await stubSSE(page)
    await open(page)
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()

    await aiPanel(page).getByRole('button', { name: 'What are the key findings?' }).click()
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0].stream).toBe(true)

    const answer = aiPanel(page).getByTestId('ai-answer')
    await expect(answer.locator('strong')).toHaveText('two findings')
    await expect(answer.locator('[data-citation]')).toHaveText(['1', '2'])
    await expect(answer).not.toContainText('[9]')

    // Save the streamed answer with citations to the private notebook.
    await aiPanel(page).getByRole('button', { name: 'Save to notebook' }).click()
    await expect(notesPanel(page)).toBeVisible()
    const editor = notesPanel(page).getByRole('textbox', { name: 'Document notebook' })
    await expect(editor).toContainText('What are the key findings?')
    await expect(editor).toContainText('two findings')
    await expect(editor).not.toContainText('[9]')
    const savedQuotes = editor.locator('figure[data-annotation-quote]')
    await expect(savedQuotes).toHaveCount(2)
    await expect(savedQuotes.first()).toContainText('Source [1]')
    await expect(savedQuotes.first()).toContainText('p. 3')

    // Wait for autosave, reload, and confirm persistence.
    await expect(notesPanel(page).getByTestId('note-save-status')).toContainText('Saved', { timeout: 5000 })
    await page.reload()
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(notesPanel(page)).toBeVisible()
    const reloadedQuotes = notesPanel(page).locator('figure[data-annotation-quote]')
    await expect(reloadedQuotes).toHaveCount(2)

    // Clicking the saved AI citation card jumps to page 3 and flashes the zebrafish passage.
    await reloadedQuotes.first().getByRole('button', { name: 'Jump to page 3' }).click()
    await expect.poll(() => shownPage(page)).toBe(3)
    await expect(page.getByTestId('flash')).toHaveAttribute('data-kind', 'passage')
    expect(errors).toEqual([])
  })

  test('selection actions (Explain, Define with technical_terms, Summarise page) send quoted ask_ai requests', async ({ page }) => {
    const errors = collectErrors(page)
    const id = seed().documents.reading
    // Inject technical terms onto the document response so Define matches "transformer" in line 10.
    await page.route(`**/library/documents/${id}/`, async (route: Route) => {
      const response = await route.fetch()
      const json = await response.json()
      await route.fulfill({ response, json: { ...json, key_terms: ['transformer', 'zebrafish'] } })
    })
    const asked = await stubSSE(page, ['Streamed answer [1].'])
    await open(page)

    // 1. Explain
    await selectLine10(page)
    await page.getByRole('button', { name: 'More AI actions' }).click()
    await page.getByRole('menuitem', { name: 'Explain' }).click()
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0].query).toBe('Explain this passage.')
    expect(asked[0].quote).toMatch(/^10\. /)
    expect(asked[0].quote_page).toBe(1)
    expect(asked[0].stream).toBe(true)

    // 2. Define (uses key_terms → matches "transformer")
    await selectLine10(page)
    await page.getByRole('button', { name: 'More AI actions' }).click()
    const defineItem = page.getByRole('menuitem', { name: /Define “transformer”/ })
    await expect(defineItem).toBeVisible()
    await defineItem.click()
    await expect.poll(() => asked.length).toBe(2)
    expect(asked[1].query).toBe('Define “transformer” as used in this paper.')
    expect(asked[1].quote).toContain('transformer')
    expect(asked[1].quote_page).toBe(1)

    // 3. Summarise this page (sends page_number: 1 and quoted selection)
    await selectLine10(page)
    await page.getByRole('button', { name: 'More AI actions' }).click()
    await page.getByRole('menuitem', { name: 'Summarise page 1' }).click()
    await expect.poll(() => asked.length).toBe(3)
    expect(asked[2].query).toBe('Summarise page 1.')
    expect(asked[2].page_number).toBe(1)
    expect(asked[2].quote).toMatch(/^10\. /)

    // 4. Command palette also offers "Summarise this page"
    await page.keyboard.press('Control+k')
    const palette = page.getByRole('dialog').getByRole('combobox')
    await palette.fill('Summarise this page')
    await page.getByRole('option', { name: 'Summarise this page', exact: true }).click()
    await expect.poll(() => asked.length).toBe(4)
    expect(asked[3].query).toBe('Summarise page 1.')
    expect(asked[3].page_number).toBe(1)
    expect(errors).toEqual([])
  })

  test('Stop generating aborts an in-flight AI stream and restores the question', async ({ page }) => {
    const errors = collectErrors(page)
    await page.route('**/library/ai-conversations/?document=*', (route: Route) => route.fulfill({ json: [] }))
    let release!: () => void
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/library/ai-conversations/ask_ai/', async (route: Route) => {
      await pending
      await route.abort()
    })

    await open(page)
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()
    const box = aiPanel(page).getByRole('textbox')
    await box.fill('Hold this stream')
    await box.press('Enter')

    const stopBtn = aiPanel(page).getByRole('button', { name: 'Stop generating' })
    await expect(stopBtn).toBeVisible()
    await stopBtn.click()
    release()

    await expect(stopBtn).toHaveCount(0)
    await expect(box).toHaveValue('Hold this stream')
    expect(errors).toEqual([])
  })

  test('voice input inside the AI composer records, cancels cleanly, and transcribes into the input', async ({ page }) => {
    const errors = collectErrors(page)
    await stubSSE(page)
    let voiceCalls = 0
    await page.route('**/library/voice-query/', async (route: Route) => {
      voiceCalls += 1
      await route.fulfill({
        status: 200,
        json: {
          transcript: 'What is the zebrafish baseline?',
          context_terms: ['zebrafish'],
          duration: 2.1,
          language: 'en',
        },
      })
    })

    // Stub MediaDevices + MediaRecorder so we can exercise VoiceButton deterministically without hardware.
    await page.addInitScript(() => {
      const fakeStream = { getTracks: () => [{ stop() {} }] } as unknown as MediaStream
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => fakeStream,
        },
      })
      class FakeMediaRecorder {
        state = 'inactive'
        mimeType = 'audio/webm'
        ondataavailable: ((e: { data: Blob }) => void) | null = null
        onstop: (() => void) | null = null
        onerror: ((e: unknown) => void) | null = null
        static isTypeSupported() {
          return true
        }
        start() {
          this.state = 'recording'
          window.setTimeout(() => {
            if (this.state === 'recording' && this.ondataavailable) {
              this.ondataavailable({ data: new Blob(['fake-audio'], { type: 'audio/webm' }) })
            }
          }, 20)
        }
        stop() {
          if (this.state === 'inactive') return
          this.state = 'inactive'
          this.onstop?.()
        }
      }
      ;(window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder
    })

    await open(page)
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()

    // Start then cancel: must NOT call /library/voice-query/.
    await aiPanel(page).getByRole('button', { name: 'Ask by voice' }).click()
    await expect(aiPanel(page).getByTestId('voice-recording')).toBeVisible()
    await aiPanel(page).getByRole('button', { name: 'Cancel recording' }).click()
    await expect(aiPanel(page).getByTestId('voice-recording')).toHaveCount(0)
    expect(voiceCalls).toBe(0)

    // Start, wait briefly for chunk, then stop: calls /library/voice-query/ and fills & focuses the composer.
    await aiPanel(page).getByRole('button', { name: 'Ask by voice' }).click()
    await expect(aiPanel(page).getByTestId('voice-recording')).toBeVisible()
    await page.waitForTimeout(50)
    await aiPanel(page).getByRole('button', { name: 'Stop recording' }).click()
    await expect.poll(() => voiceCalls).toBe(1)
    const box = aiPanel(page).getByRole('textbox')
    await expect(box).toHaveValue('What is the zebrafish baseline?')
    await expect(box).toBeFocused()
    expect(errors).toEqual([])
  })

  test('cross-check with My Library toggle persists, renders clickable related cards, and bulk-clears conversation', async ({ page }) => {
    const errors = collectErrors(page)
    const id = seed().documents.reading
    const relatedId = seed().documents.text
    const asked: AskBody[] = []
    const cleared: Array<{ document_id?: number; web_clip_id?: number }> = []
    const relatedDocs = [
      {
        id: relatedId,
        title: 'Sibling Benchmark Study',
        extracted_title: 'Sibling Benchmark Study',
        type: 'document' as const,
        similarity_score: 0.88,
        best_page: 2,
        excerpt: 'Sibling study corroborates the zebrafish baseline under noisy conditions.',
      },
    ]

    const savedHistory: Array<Record<string, unknown>> = []
    await page.route('**/library/ai-conversations/?document=*', (route: Route) => route.fulfill({ json: savedHistory }))
    await page.route('**/library/ai-conversations/clear/', async (route: Route) => {
      cleared.push(route.request().postDataJSON() as { document_id?: number; web_clip_id?: number })
      savedHistory.length = 0
      await route.fulfill({ json: { deleted: 1 } })
    })
    await page.route('**/library/ai-conversations/ask_ai/', async (route: Route) => {
      const body = route.request().postDataJSON() as AskBody
      asked.push(body)
      const rel = body.include_library ? relatedDocs : []
      const conversation = {
        id: 2500 + asked.length,
        user: { id: 1, username: 'e2e_owner', first_name: 'Owner', last_name: '' },
        document: body.document_id,
        user_question: body.query,
        ai_response: 'This paper complements Sibling Benchmark Study [1].',
        page_reference: null,
        cited_text: '',
        sources: SOURCES,
        related_documents: rel,
        ai_model: 'stub-stream',
        token_count: 30,
        created_at: new Date().toISOString(),
      }
      savedHistory.push(conversation)
      const payload = sseBody([
        { event: 'sources', data: { sources: SOURCES, related_documents: rel } },
        { event: 'delta', data: { text: conversation.ai_response } },
        { event: 'done', data: { conversation } },
      ])
      await route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: payload })
    })

    await open(page)
    await page.evaluate(() => localStorage.removeItem('pp.viewer.includeLibrary'))
    await rail(page).getByRole('button', { name: 'Ask PaperPal' }).click()

    const toggle = aiPanel(page).getByRole('switch', { name: 'Cross-check with My Library' })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()

    await aiPanel(page).getByRole('button', { name: 'What are the key findings?' }).click()
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0].include_library).toBe(true)

    const cards = aiPanel(page).getByTestId('related-library-cards')
    await expect(cards).toBeVisible()
    await expect(cards).toContainText('Strong match')
    await expect(cards).toContainText('Sibling study corroborates')
    const relLink = cards.getByRole('link', { name: /Sibling Benchmark Study.*p\. 2/i })
    await expect(relLink).toHaveAttribute('href', `/doc/${relatedId}?page=2`)

    // Reload confirms preference persisted in localStorage AND related cards survive reload from history
    await page.reload()
    await page.waitForFunction(() => (window as unknown as { __ppPositionRestored?: boolean }).__ppPositionRestored === true)
    await expect(aiPanel(page).getByRole('switch', { name: 'Cross-check with My Library' })).toBeChecked()
    await expect(aiPanel(page).getByTestId('related-library-cards')).toContainText('Sibling Benchmark Study')

    // Clear conversation uses bulk POST /library/ai-conversations/clear/
    await aiPanel(page).getByRole('button', { name: 'Conversation options' }).click()
    await page.getByRole('menuitem', { name: 'Clear conversation' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Clear conversation' }).click()
    await expect.poll(() => cleared.length).toBe(1)
    expect(cleared[0]).toEqual({ document_id: id })
    await expect(aiPanel(page).getByText('Ask PaperPal about this paper')).toBeVisible()
    expect(errors).toEqual([])
  })
})

test.describe('Phase 6 — viewer role and phone layout', () => {
  test.use({ storageState: storageState('viewer') })

  test('a viewer can run selection AI actions (Explain)', async ({ page }) => {
    const errors = collectErrors(page)
    const asked = await stubSSE(page, ['Viewer explanation [1].'])
    await open(page, 'viewer')

    await selectLine10(page)
    await page.getByRole('button', { name: 'More AI actions' }).click()
    await page.getByRole('menuitem', { name: 'Explain' }).click()
    await expect.poll(() => asked.length).toBe(1)
    expect(asked[0].query).toBe('Explain this passage.')
    await expect(aiPanel(page).getByTestId('ai-answer')).toContainText('Viewer explanation')
    expect(errors).toEqual([])
  })
})

test.describe('Phase 6 — AI on a phone', () => {
  test.use({ storageState: storageState('owner'), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('streams an answer and saves it to the notebook inside the phone sheet', async ({ page }) => {
    const errors = collectErrors(page)
    const id = seed().documents.reading
    await apiAs('owner', 'PUT', `/library/documents/${id}/note/`, {
      content: { type: 'doc', content: [{ type: 'paragraph' }] },
    })
    await stubSSE(page)
    await open(page)

    await page.locator('[data-topbar]').getByRole('button', { name: 'Workspace panels' }).tap()
    const sheet = page.getByRole('region', { name: 'Side panel' })
    await expect(sheet.getByRole('button', { name: 'Ask by voice' })).toBeVisible()
    await sheet.getByRole('button', { name: 'What are the key findings?' }).tap()
    await expect(sheet.getByTestId('ai-answer')).toContainText('two findings')

    await sheet.getByRole('button', { name: 'Save to notebook' }).tap()
    await expect(sheet.getByRole('tab', { name: 'Notes' })).toHaveAttribute('aria-selected', 'true')
    await expect(sheet.getByRole('textbox', { name: 'Document notebook' })).toContainText('two findings')
    expect(errors).toEqual([])
  })
})
