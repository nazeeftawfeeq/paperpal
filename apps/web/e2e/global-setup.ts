/**
 * Seeds the e2e data (`manage.py seed_e2e --workers N`), verifies each worker's Django session
 * cookie + fetches a CSRF cookie, and saves them as Playwright storage states in e2e/.auth/.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { request, type FullConfig } from '@playwright/test'
import { API_BASE, AUTH_DIR, ROLES, type Role, type Seed } from './env'
import { BACKEND_DIR, getLocalE2EConfig, resolveBackendPython } from './localDb'

type RawSlot = Seed & { sessions: Record<Role, string> }

export default async function globalSetup(config: FullConfig) {
  const local = getLocalE2EConfig()
  const baseURL = config.projects[0].use.baseURL ?? local.baseUrl
  const url = new URL(baseURL)
  const cookieDomain = url.hostname
  const isSecure = url.protocol === 'https:'
  const password = process.env.E2E_PASSWORD ?? 'paperpal-e2e-local'
  const workers = Math.max(1, Number(config.workers || 1))
  const py = resolveBackendPython()
  const pyOpts = {
    cwd: BACKEND_DIR,
    encoding: 'utf8' as const,
    env: local.backendEnv,
  }
  if (local.useLocalDb) {
    execFileSync(py, ['manage.py', 'migrate', '--noinput'], pyOpts)
  }
  const out = execFileSync(py, ['manage.py', 'seed_e2e', '--password', password, '--workers', String(workers)], pyOpts)
  // Django may log above the JSON; it's the last line.
  const parsed = JSON.parse(out.trim().split('\n').pop() ?? '{}') as RawSlot & { workers?: RawSlot[] }
  const slots: RawSlot[] = parsed.workers ?? [parsed]

  mkdirSync(AUTH_DIR, { recursive: true })
  const api = await request.newContext()
  try {
    await Promise.all(
      slots.map(async (slot, idx) => {
        await Promise.all(
          ROLES.map(async (role) => {
            const sessionId = slot.sessions[role]
            const me = await api.get(`${API_BASE}/accounts/me/`, {
              headers: { Cookie: `sessionid=${sessionId}` },
            })
            if (!me.ok()) {
              throw new Error(`Session check for ${slot.users[role]} failed: ${me.status()} ${await me.text()}`)
            }
            const csrfResp = await api.get(`${API_BASE}/accounts/csrf/`, {
              headers: { Cookie: `sessionid=${sessionId}` },
            })
            if (!csrfResp.ok()) {
              throw new Error(`CSRF fetch for ${slot.users[role]} failed: ${csrfResp.status()}`)
            }
            const setCookies = csrfResp.headersArray().filter((h) => h.name.toLowerCase() === 'set-cookie')
            let csrfToken = (await csrfResp.json() as { csrfToken: string }).csrfToken
            for (const header of setCookies) {
              const match = header.value.match(/^csrftoken=([^;]+)/)
              if (match) csrfToken = decodeURIComponent(match[1])
            }

            const stateJson = JSON.stringify({
              cookies: [
                {
                  name: 'sessionid',
                  value: sessionId,
                  domain: cookieDomain,
                  path: '/',
                  expires: -1,
                  httpOnly: true,
                  secure: isSecure,
                  sameSite: 'Lax',
                },
                {
                  name: 'csrftoken',
                  value: csrfToken,
                  domain: cookieDomain,
                  path: '/',
                  expires: -1,
                  httpOnly: false,
                  secure: isSecure,
                  sameSite: 'Lax',
                },
              ],
              origins: [
                {
                  origin: url.origin,
                  localStorage: [
                    {
                      name: `pp-guide:v1:${slot.userIds[role]}`,
                      value: JSON.stringify({ libraryDone: true, viewerDone: true, dismissed: true }),
                    },
                  ],
                },
              ],
            })
            writeFileSync(`${AUTH_DIR}/w${idx}-${role}.json`, stateJson)
            if (idx === 0) writeFileSync(`${AUTH_DIR}/${role}.json`, stateJson)
          }),
        )
        const seedData: Seed = {
          users: slot.users,
          userIds: slot.userIds,
          documents: slot.documents,
          folders: slot.folders,
          annotations: slot.annotations,
        }
        const seedJson = JSON.stringify(seedData)
        writeFileSync(`${AUTH_DIR}/seed-${idx}.json`, seedJson)
        if (idx === 0) writeFileSync(`${AUTH_DIR}/seed.json`, seedJson)
      }),
    )
  } finally {
    await api.dispose()
  }
}
