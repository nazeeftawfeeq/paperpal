/**
 * Seeds the e2e data (`manage.py seed_e2e`), logs each test user in through the API, and
 * saves their tokens as Playwright storage states in e2e/.auth/ (gitignored).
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

export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL ?? 'http://localhost:5173'
  const password = process.env.E2E_PASSWORD ?? 'paperpal-e2e-local'
  const out = execFileSync(python(), ['manage.py', 'seed_e2e', '--password', password], {
    cwd: '../backend',
    encoding: 'utf8',
  })
  // Django may log above the JSON; it's the last line.
  const seed = JSON.parse(out.trim().split('\n').pop() ?? '{}') as Omit<Seed, 'userIds'>

  mkdirSync(AUTH_DIR, { recursive: true })
  const api = await request.newContext()
  const userIds: Record<string, number> = {}
  for (const role of ROLES) {
    const login = await api.post(`${API_BASE}/accounts/token/`, { data: { username: seed.users[role], password } })
    if (!login.ok()) throw new Error(`Login as ${seed.users[role]} failed: ${login.status()} ${await login.text()}`)
    const { access, refresh } = await login.json()
    const me = await api.get(`${API_BASE}/accounts/me/`, { headers: { Authorization: `Bearer ${access}` } })
    userIds[role] = (await me.json()).id
    writeFileSync(
      `${AUTH_DIR}/${role}.json`,
      JSON.stringify({
        cookies: [],
        origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: 'access', value: access }, { name: 'refresh', value: refresh }] }],
      }),
    )
  }
  await api.dispose()
  writeFileSync(`${AUTH_DIR}/seed.json`, JSON.stringify({ ...seed, userIds }))
}
