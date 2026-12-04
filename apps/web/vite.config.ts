import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The app's folder, where npm runs vite and vitest. (No @types/node here, hence the cast.)
const nodeProcess = (globalThis as unknown as {
  process: { cwd(): string; env?: Record<string, string | undefined> }
}).process
const root = nodeProcess.cwd().replace(/\\/g, '/')
const backendTarget = nodeProcess.env?.VITE_BACKEND_TARGET || 'http://127.0.0.1:8000'

const proxy = {
  // Proxy API, allauth headless, OAuth callbacks and local media so dev/e2e stays single-origin
  // and httpOnly session + CSRF cookies work without cross-site setup.
  // changeOrigin stays false so Django sees Host: localhost:<port> when building OAuth redirect_uris.
  '/api': { target: backendTarget, changeOrigin: false },
  '/_allauth': { target: backendTarget, changeOrigin: false },
  '/accounts': { target: backendTarget, changeOrigin: false },
  '/media': { target: backendTarget, changeOrigin: false },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { proxy },
  preview: { proxy },
  resolve: {
    alias: {
      // EmbedPDF's QuickJS sandbox is the only thing that can run a PDF's JavaScript. We never
      // register actionsPlugin; this also keeps the sandbox out of the build if anything imports it.
      '@embedpdf/core-js-sandbox': `${root}/src/lib/stubs/no-js-sandbox.ts`,
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
