import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// The app's folder, where npm runs vite and vitest. (No @types/node here, hence the cast.)
const root = (globalThis as unknown as { process: { cwd(): string } }).process.cwd().replace(/\\/g, '/')

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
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
