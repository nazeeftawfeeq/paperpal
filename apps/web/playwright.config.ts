/**
 * End-to-end tests (e2e/): a real browser against the running dev stack. They don't start
 * anything: the API (port 8000), the web dev server (5173) and Postgres must be up. Run with
 * `npm run test:e2e`. The global setup seeds throwaway users and documents through
 * `manage.py seed_e2e`, which spends no AI money.
 */
import { defineConfig, devices } from '@playwright/test'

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
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 900 } } }],
})
