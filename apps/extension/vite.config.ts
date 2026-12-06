import { defineConfig } from 'vitest/config';
import { loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { crx } from '@crxjs/vite-plugin';
import baseManifest from './manifest.json';

function toOriginPattern(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

function resolveExternallyConnectableMatches(env: Record<string, string>): string[] {
  const explicit = (env.VITE_EXTERNALLY_CONNECTABLE_ORIGINS || '')
    .split(',')
    .map((entry) => toOriginPattern(entry))
    .filter((entry): entry is string => Boolean(entry));
  if (explicit.length > 0) {
    return Array.from(new Set(explicit));
  }

  const webUrl = (env.VITE_WEB_URL || '').trim();
  if (!webUrl) {
    return baseManifest.externally_connectable.matches;
  }

  try {
    const parsed = new URL(webUrl);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      const port = parsed.port ? `:${parsed.port}` : '';
      return [
        `${parsed.protocol}//localhost${port}/*`,
        `${parsed.protocol}//127.0.0.1${port}/*`,
      ];
    }
    return [`${parsed.origin}/*`];
  } catch {
    return baseManifest.externally_connectable.matches;
  }
}

function resolveHostPermissions(env: Record<string, string>): string[] {
  const apiBase = (env.VITE_API_BASE || '').trim();
  if (!apiBase) {
    return baseManifest.host_permissions;
  }
  const apiPattern = toOriginPattern(apiBase);
  if (!apiPattern) {
    return baseManifest.host_permissions;
  }
  const parsed = new URL(apiBase);
  if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
    return Array.from(new Set([apiPattern, ...baseManifest.host_permissions]));
  }
  return [apiPattern, '<all_urls>'];
}

/**
 * Resolves CRXJS `?script` asset imports (used with `chrome.scripting.executeScript`)
 * when running under Vitest without the CRXJS Vite plugin.
 */
function vitestCrxScriptStub(): Plugin {
  const VIRTUAL_PREFIX = '\0crx-script:';
  return {
    name: 'vitest-crx-script-stub',
    enforce: 'pre',
    resolveId(source) {
      if (/\?script(&[a-z]+)?$/.test(source)) {
        return `${VIRTUAL_PREFIX}${source}`;
      }
      return null;
    },
    load(id) {
      if (id.startsWith(VIRTUAL_PREFIX)) {
        const clean = id.slice(VIRTUAL_PREFIX.length).replace(/\?script(&[a-z]+)?$/, '');
        return `export default ${JSON.stringify(`${clean}.js`)};`;
      }
      return null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const isTest = Boolean(process.env.VITEST);
  const env = loadEnv(mode, process.cwd(), '');
  const manifest = {
    ...baseManifest,
    host_permissions: resolveHostPermissions(env),
    externally_connectable: {
      matches: resolveExternallyConnectableMatches(env),
    },
  };

  return {
    plugins: isTest
      ? [react(), vitestCrxScriptStub()]
      : [react(), tailwindcss(), crx({ manifest: manifest as any })],

    build: {
      outDir: 'dist',
      rollupOptions: {
        input: {
          sidepanel: 'sidepanel.html',
          popup: 'popup.html',
        },
      },
    },

    server: {
      port: 5174,
      strictPort: true,
      hmr: {
        port: 5174,
      },
    },

    test: {
      include: ['src/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      restoreMocks: true,
    },
  };
});
