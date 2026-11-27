/** Settings and helpers shared by the e2e global setup and the specs. */
import { readFileSync } from 'node:fs'
import { expect, type Page } from '@playwright/test'

export const API_BASE = process.env.E2E_API_BASE ?? 'http://localhost:8000/api/v1'
/** The viewer route under test (`/doc`). */
export const VIEWER_ROUTE = process.env.E2E_VIEWER_ROUTE ?? '/doc'
export const AUTH_DIR = 'e2e/.auth'
export const ROLES = ['owner', 'commenter', 'viewer'] as const
export type Role = (typeof ROLES)[number]

export interface Seed {
  users: Record<Role, string>
  userIds: Record<Role, number>
  documents: { text: number; js_payload: number }
  annotations: { commenter_highlight: string }
}

export const seed = (): Seed => JSON.parse(readFileSync(`${AUTH_DIR}/seed.json`, 'utf8'))
export const storageState = (role: Role) => `${AUTH_DIR}/${role}.json`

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

/** Call our API as the page's user (the token is in its localStorage). */
export function api<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  return page.evaluate(
    async ({ base, method, path, body }) => {
      const r = await fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${localStorage.getItem('access')}`, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      const text = await r.text()
      return { status: r.status, data: text ? JSON.parse(text) : null }
    },
    { base: API_BASE, method, path, body },
  ) as Promise<{ status: number; data: T }>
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
