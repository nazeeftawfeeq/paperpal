/**
 * End-to-end tests (e2e/): a real browser against PaperPal.
 *
 * When `E2E_DATABASE_URL` is set (in process env or `apps/backend/.env`) and `E2E_BASE_URL` is
 * unset, Playwright automatically starts an isolated Django (8001) + Vite (5174) stack against
 * local Postgres (`paperpal_e2e`) and `media/e2e/`, leaving your dev server and dev DB untouched.
 * Pass `E2E_BASE_URL=http://localhost:5173` (or `E2E_LOCAL_DB=0`) to target an existing dev stack.
 */
import { defineConfig, devices } from '@playwright/test'
import { BACKEND_DIR, getLocalE2EConfig, resolveBackendPython, WEB_DIR } from './e2e/localDb'

const local = getLocalE2EConfig()

export default defineConfig({
  testDir: './e2e',
  // Each worker gets its own seeded users and documents (`seed_e2e --workers N`), so spec
  // files run in parallel while tests inside each file stay serial. Override with E2E_WORKERS.
  workers: Math.max(1, Number(process.env.E2E_WORKERS ?? 4)),
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  globalSetup: './e2e/global-setup.ts',
  outputDir: './e2e/.results',
  reporter: [['list']],
  use: {
    baseURL: local.baseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  ...(local.useLocalDb
    ? {
        webServer: [
          {
            command: `"${resolveBackendPython()}" manage.py runserver 127.0.0.1:${local.apiPort} --noreload`,
            cwd: BACKEND_DIR,
            port: local.apiPort,
            timeout: 60_000,
            reuseExistingServer: false,
            env: local.backendEnv,
          },
          {
            // Serve a fast unminified bundle (`vite preview`) instead of unbundled dev ESM so
            // 4 parallel browser contexts don't contend on 250+ individual `.tsx` module requests.
            command: `node ./node_modules/vite/bin/vite.js build --outDir node_modules/.e2e-dist --minify false && node ./node_modules/vite/bin/vite.js preview --outDir node_modules/.e2e-dist --port ${local.webPort} --strictPort --host localhost`,
            cwd: WEB_DIR,
            port: local.webPort,
            timeout: 120_000,
            reuseExistingServer: false,
            env: {
              ...local.backendEnv,
              VITE_E2E: '1',
              VITE_BACKEND_TARGET: local.apiOrigin,
            },
          },
        ],
      }
    : {}),
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
})
