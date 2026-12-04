/**
 * Local E2E database & isolated stack configuration.
 *
 * When `E2E_DATABASE_URL` is set (in process env or `apps/backend/.env`) and `E2E_BASE_URL` is
 * not explicitly provided (and `E2E_LOCAL_DB !== '0'`), Playwright automatically boots an isolated
 * Django + Vite pair on ports 8001 / 5174 backed by that local Postgres database and `media/e2e/`,
 * leaving the regular dev server (8000 / 5173) and remote Neon dev DB completely untouched.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const E2E_DIR = dirname(fileURLToPath(import.meta.url))
export const WEB_DIR = resolve(E2E_DIR, '..')
export const BACKEND_DIR = resolve(E2E_DIR, '../../backend')

/** Read a single key from `apps/backend/.env` without pulling in a dotenv dependency. */
function readBackendEnvVar(key: string): string {
  const envPath = resolve(BACKEND_DIR, '.env')
  if (!existsSync(envPath)) return ''
  const raw = readFileSync(envPath, 'utf8')
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq === -1) continue
    if (trimmed.slice(0, eq).trim() !== key) continue
    let val = trimmed.slice(eq + 1).trim()
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1)
    }
    return val.trim()
  }
  return ''
}

export function resolveBackendPython(): string {
  if (process.env.E2E_PYTHON) return process.env.E2E_PYTHON
  const venv = resolve(
    BACKEND_DIR,
    process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python',
  )
  if (!existsSync(venv)) {
    throw new Error(`No backend venv at ${venv}; set E2E_PYTHON to its python.`)
  }
  return venv
}

export interface LocalE2EConfig {
  useLocalDb: boolean
  databaseUrl: string
  apiPort: number
  webPort: number
  baseUrl: string
  apiBase: string
  apiOrigin: string
  backendEnv: Record<string, string>
}

let cached: LocalE2EConfig | null = null

export function getLocalE2EConfig(): LocalE2EConfig {
  if (cached) return cached

  const explicitBase = process.env.E2E_BASE_URL?.trim() || ''
  const localDisabled = process.env.E2E_LOCAL_DB?.trim() === '0'
  const databaseUrl =
    process.env.E2E_DATABASE_URL?.trim() || readBackendEnvVar('E2E_DATABASE_URL')

  const useLocalDb = !explicitBase && !localDisabled && Boolean(databaseUrl)
  const apiPort = Number(process.env.E2E_API_PORT ?? 8001)
  const webPort = Number(process.env.E2E_WEB_PORT ?? 5174)
  const baseUrl = useLocalDb
    ? `http://localhost:${webPort}`
    : explicitBase || 'http://localhost:5173'
  const apiBase = process.env.E2E_API_BASE?.trim() || `${baseUrl}/api/v1`
  const apiOrigin = `http://127.0.0.1:${apiPort}`

  const baseEnv: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined) baseEnv[k] = v
  }
  // Ensure localhost / 127.0.0.1 bypasses any host HTTP proxy (Vite proxy, Playwright APIRequestContext).
  const existingNoProxy = baseEnv.NO_PROXY || baseEnv.no_proxy || ''
  const noProxyParts = new Set(
    existingNoProxy
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  noProxyParts.add('localhost')
  noProxyParts.add('127.0.0.1')
  const noProxy = [...noProxyParts].join(',')
  baseEnv.NO_PROXY = noProxy
  baseEnv.no_proxy = noProxy
  process.env.NO_PROXY = noProxy
  process.env.no_proxy = noProxy

  const backendEnv: Record<string, string> = useLocalDb
    ? {
        ...baseEnv,
        DATABASE_URL: databaseUrl,
        DB_CONN_MAX_AGE: '0',
        USE_R2: '0',
        DEBUG: 'True',
        MEDIA_ROOT: resolve(BACKEND_DIR, 'media', 'e2e'),
        FRONTEND_URL: baseUrl,
        CORS_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}`,
        CSRF_TRUSTED_ORIGINS: `http://localhost:${webPort},http://127.0.0.1:${webPort}`,
        E2E_FAST_HASHERS: '1',
        THROTTLE_DEMO_LOGIN: '1000/hour',
        THROTTLE_EXTENSION_TOKEN: '1000/hour',
        THROTTLE_UPLOAD: '1000/hour',
        SENTRY_DSN: '',
        LOG_LEVEL: 'WARNING',
        DJANGO_LOG_LEVEL: 'ERROR',
        PYTHONUNBUFFERED: '1',
      }
    : baseEnv

  cached = {
    useLocalDb,
    databaseUrl,
    apiPort,
    webPort,
    baseUrl,
    apiBase,
    apiOrigin,
    backendEnv,
  }
  return cached
}
