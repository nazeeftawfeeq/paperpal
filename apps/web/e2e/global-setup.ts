/**
 * Seeds the e2e data (`manage.py seed_e2e --workers N`), logs each worker's test users in
 * through the API in parallel, and saves their tokens as Playwright storage states in
 * e2e/.auth/ (gitignored).
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { request, type FullConfig } from '@playwright/test'
import { API_BASE, AUTH_DIR, ROLES, type Seed } from './env'

function python(): string {
  if (process.env.E2E_PYTHON) return process.env.E2E_PYTHON
  const venv = process.platform === 'win32' ? '../backend/.venv/Scripts/python.exe' : '../backend/.venv/bin/python'
  if (!existsSync(venv)) throw new Error(`No backend venv at ${venv}; set E2E_PYTHON to its python.`)
  return venv
}

type RawSlot = Omit<Seed, 'userIds'>

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL ?? 'http://localhost:5173'
  const origin = new URL(baseURL).origin
  const password = process.env.E2E_PASSWORD ?? 'paperpal-e2e-local'
  const workers = Math.max(1, Number(config.workers || 1))
  const out = execFileSync(python(), ['manage.py', 'seed_e2e', '--password', password, '--workers', String(workers)], {
    cwd: '../backend',
    encoding: 'utf8',
  })
  // Django may log above the JSON; it's the last line.
  const parsed = JSON.parse(out.trim().split('\n').pop() ?? '{}') as RawSlot & { workers?: RawSlot[] }
  const slots: RawSlot[] = parsed.workers ?? [parsed]

  mkdirSync(AUTH_DIR, { recursive: true })
  const api = await request.newContext()
  try {
    await Promise.all(
      slots.map(async (slot, idx) => {
        const userIds: Record<string, number> = {}
        await Promise.all(
          ROLES.map(async (role) => {
            const login = await api.post(`${API_BASE}/accounts/token/`, {
              data: { username: slot.users[role], password },
            })
            if (!login.ok()) {
              throw new Error(`Login as ${slot.users[role]} failed: ${login.status()} ${await login.text()}`)
            }
            const { access, refresh } = await login.json()
            const me = await api.get(`${API_BASE}/accounts/me/`, {
              headers: { Authorization: `Bearer ${access}` },
            })
            userIds[role] = (await me.json()).id
            const stateJson = JSON.stringify({
              cookies: [],
              origins: [{ origin, localStorage: [{ name: 'access', value: access }, { name: 'refresh', value: refresh }] }],
            })
            writeFileSync(`${AUTH_DIR}/w${idx}-${role}.json`, stateJson)
            if (idx === 0) writeFileSync(`${AUTH_DIR}/${role}.json`, stateJson)
          }),
        )
        const seedJson = JSON.stringify({ ...slot, userIds })
        writeFileSync(`${AUTH_DIR}/seed-${idx}.json`, seedJson)
        if (idx === 0) writeFileSync(`${AUTH_DIR}/seed.json`, seedJson)
      }),
    )
  } finally {
    await api.dispose()
  }
}
