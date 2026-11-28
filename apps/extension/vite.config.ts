import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const manifest = {
    ...baseManifest,
    host_permissions: resolveHostPermissions(env),
    externally_connectable: {
      matches: resolveExternallyConnectableMatches(env),
    },
  };

  return {
    plugins: [
      react(),
      crx({ manifest: manifest as any }),
    ],

    build: {
      outDir: 'dist',
      rollupOptions: {
        input: {
          popup: 'popup.html',
          sidepanel: 'sidepanel.html',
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
  };
});
