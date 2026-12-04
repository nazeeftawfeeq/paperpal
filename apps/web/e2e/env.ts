/** Settings and helpers shared by the e2e global setup and the specs. */
import { existsSync, readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'
import { getLocalE2EConfig } from './localDb'

const localE2E = getLocalE2EConfig()
export const BASE_URL = localE2E.baseUrl
export const API_BASE = localE2E.apiBase
/** The viewer route under test (`/doc`). */
export const VIEWER_ROUTE = process.env.E2E_VIEWER_ROUTE ?? '/doc'
export const AUTH_DIR = 'e2e/.auth'
export const ROLES = ['owner', 'commenter', 'viewer'] as const
export type Role = (typeof ROLES)[number]

export interface Seed {
  users: Record<Role, string>
  userIds: Record<Role, number>
  documents: {
    text: number
    js_payload: number
    reading: number
    /** In the owner's private "[e2e] Lab" folder, shared on its own with the commenter. */
    nested_shared: number
    /** In "[e2e] Shared subfolder" (inside Lab), which is shared with the commenter. */
    in_subfolder: number
    /** The owner's paper that failed processing (Needs attention). */
    failed: number
    /** Four pages; the owner has read to page 3 and highlighted it (Continue reading). */
    progress: number
  }
  folders: { lab: number; shared_subfolder: number }
  annotations: { commenter_highlight: string }
}

/** Current Playwright worker slot (`0` outside a parallel worker). */
export function workerIndex(): number {
  const n = Number(process.env.TEST_PARALLEL_INDEX ?? 0)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
}

export const seed = (): Seed => {
  const workerPath = `${AUTH_DIR}/seed-${workerIndex()}.json`
  const path = existsSync(workerPath) ? workerPath : `${AUTH_DIR}/seed.json`
  return JSON.parse(readFileSync(path, 'utf8'))
}

export const storageState = (role: Role): string => {
  const workerPath = `${AUTH_DIR}/w${workerIndex()}-${role}.json`
  return existsSync(workerPath) ? workerPath : `${AUTH_DIR}/${role}.json`
}

/** What a test reads off an engine annotation (`window.__ppTest.annotation.list()`). */
export interface EngineAnnotation {
  nm: string
  subtype: string
  author: string
  userId: string | null
  locked: boolean
  color: string
}

/** Console errors and failed requests seen by the page, so a test can assert there were none. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

/** Open a document in the viewer and wait until our annotation rows are loaded into it. */
export async function openDocument(page: Page, documentId: number) {
  await page.goto(`${VIEWER_ROUTE}/${documentId}`)
  await page.waitForFunction(() => {
    const t = (window as unknown as { __ppTest?: { loaded: () => boolean } }).__ppTest
    return !!t && t.loaded()
  })
}

/** The engine's annotations, as the test needs them. */
export function engineAnnotations(page: Page): Promise<EngineAnnotation[]> {
  return page.evaluate(() => {
    type A = { nm: string; subtype: string; author: string; userId: string | null; locked: boolean; color: string }
    const t = (window as unknown as { __ppTest: { annotation: { list(): A[] } } }).__ppTest
    return t.annotation.list().map(({ nm, subtype, author, userId, locked, color }) => ({ nm, subtype, author, userId, locked, color }))
  })
}

/** Call our API as the page's user (httpOnly session cookie + X-CSRFToken). */
export function api<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const getCookie = (name: string) => {
        for (const part of document.cookie.split(';')) {
          const eq = part.indexOf('=')
          if (eq !== -1 && part.slice(0, eq).trim() === name) {
            return decodeURIComponent(part.slice(eq + 1).trim())
          }
        }
        return ''
      }
      const csrf = getCookie('csrftoken')
      const r = await fetch(`/api/v1${path}`, {
        method,
        credentials: 'include',
        headers: {
          ...(csrf ? { 'X-CSRFToken': csrf } : {}),
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await r.text()
      return { status: r.status, data: text ? JSON.parse(text) : null }
    },
    { method, path, body },
  ) as Promise<{ status: number; data: T }>
}

/** Call our API as a test user from Node, with no page needed (their saved session + CSRF cookies). */
export async function apiAs<T = unknown>(role: Role, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const state = JSON.parse(readFileSync(storageState(role), 'utf8')) as {
    cookies: { name: string; value: string }[]
  }
  const sessionId = state.cookies.find((c) => c.name === 'sessionid')?.value ?? ''
  const csrf = state.cookies.find((c) => c.name === 'csrftoken')?.value ?? ''
  const r = await fetch(API_BASE + path, {
    method,
    headers: {
      Cookie: `sessionid=${sessionId}; csrftoken=${csrf}`,
      'X-CSRFToken': csrf,
      Referer: `${BASE_URL}/`,
      'Content-Type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await r.text()
  return { status: r.status, data: text ? JSON.parse(text) : null }
}

/** The page number the visible pill (or phone bar) shows, 1-based. */
export async function shownPage(page: Page): Promise<number> {
  return Number(await page.locator('input[aria-label="Page number"]:visible').inputValue())
}

/** The main view's state, from the engine. */
export function stageState(page: Page) {
  return page.evaluate(() => {
    type S = { getCurrentPageIndex(): number; getZoomLevel(): number; getZoomMode(): string; getViewRotation(): number }
    const s = (window as unknown as { __ppTest: { stage: S } }).__ppTest.stage
    return { pageIndex: s.getCurrentPageIndex(), zoom: s.getZoomLevel(), mode: s.getZoomMode(), rotation: s.getViewRotation() }
  })
}

export interface Row {
  id: number
  client_id: string
  kind: string
  color: string
  text: string
  user: { username: string }
}

/** Our stored rows for a document. */
export async function rows(page: Page, documentId: number): Promise<Row[]> {
  const { data } = await api<Row[] | { results: Row[] }>(page, 'GET', `/library/annotations/?document_id=${documentId}`)
  return Array.isArray(data) ? data : data.results
}

/** Wait until the stored rows satisfy `check` (saving is asynchronous). */
export async function expectRows(page: Page, documentId: number, check: (rows: Row[]) => boolean) {
  await expect.poll(async () => check(await rows(page, documentId))).toBe(true)
}

/** Screen coordinates of a point on the first page, given in page space (points, y down). */
export async function firstPage(page: Page) {
  const box = await page.locator('img[src^="blob:"]').first().boundingBox()
  if (!box) throw new Error('the first page is not on screen')
  const size = await page.evaluate(
    () => (window as unknown as { __ppTest: { pages: { size: { width: number } }[] } }).__ppTest.pages[0].size,
  )
  const scale = box.width / size.width
  const at = (x: number, y: number) => ({ x: box.x + x * scale, y: box.y + y * scale })
  /** A screenshot clip around a page-space box. */
  const clip = (x0: number, y0: number, x1: number, y1: number) => {
    const a = at(x0, y0)
    const b = at(x1, y1)
    return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y }
  }
  return { at, clip, scale }
}

/** Make a tool the active one, through the engine. */
export function activateTool(page: Page, toolId: string) {
  return page.evaluate((id) => {
    const t = (window as unknown as { __ppTest: { interaction: { activateTool(id: string): void } } }).__ppTest
    t.interaction.activateTool(id)
  }, toolId)
}

/** What the engine says about the user's selection and tool, after a gesture. */
export function engineState(page: Page) {
  return page.evaluate(() => {
    type T = {
      annotation: { selection: { getSelected(): unknown[] } }
      selection: { hasSelection(): boolean }
      interaction: { getActiveToolId(): string }
    }
    const t = (window as unknown as { __ppTest: T }).__ppTest
    return {
      selectedAnnotations: t.annotation.selection.getSelected().length,
      textSelected: t.selection.hasSelection(),
      tool: t.interaction.getActiveToolId(),
    }
  })
}

/** The test's marker colour for drawings (green): `markerShift` finds its pixels. */
export const MARKER_COLOR = '#2F9E44'

/**
 * Decode PNG screenshots in the page (no image library needed) and measure them:
 * `dark` counts pixels dark enough to be text; `marker` lists the pixels in MARKER_COLOR.
 */
function measure(page: Page, pngs: Buffer[]): Promise<{ dark: number; marker: [number, number][] }[]> {
  return page.evaluate(async (all) => {
    const out: { dark: number; marker: [number, number][] }[] = []
    for (const b64 of all) {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('no 2d context')
      ctx.drawImage(bitmap, 0, 0)
      const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
      let dark = 0
      const marker: [number, number][] = []
      for (let i = 0; i < data.length; i += 4) {
        const [r, g, b] = [data[i], data[i + 1], data[i + 2]]
        if (r + g + b < 200) dark++
        if (g > 120 && r < 110 && b < 120 && g - r > 50) marker.push([(i / 4) % bitmap.width, Math.floor(i / 4 / bitmap.width)])
      }
      out.push({ dark, marker })
    }
    return out
  }, pngs.map((png) => png.toString('base64')))
}

/** How many pixels in a screenshot are dark enough to be text. */
export async function darkPixels(page: Page, png: Buffer): Promise<number> {
  return (await measure(page, [png]))[0].dark
}

/**
 * How far a drawing in MARKER_COLOR moved between two screenshots of the same area: for each
 * marker pixel in either, the distance to the nearest one in the other, in screen pixels.
 */
export async function markerShift(page: Page, before: Buffer, after: Buffer) {
  const [a, b] = (await measure(page, [before, after])).map((m) => m.marker)
  const nearest = (from: [number, number][], to: [number, number][]) =>
    from.map(([x, y]) => Math.min(...to.map(([u, v]) => Math.hypot(x - u, y - v)))).sort((p, q) => p - q)
  const d = [...nearest(a, b), ...nearest(b, a)].sort((p, q) => p - q)
  return { pixels: a.length, max: d[d.length - 1] ?? 0, p95: d[Math.floor(d.length * 0.95)] ?? 0 }
}
