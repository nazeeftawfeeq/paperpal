import { vi } from 'vitest';

type StorageChangeListener = (
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string
) => void;

function createMemoryArea(areaName: 'local' | 'session', listeners: Set<StorageChangeListener>) {
  const store = new Map<string, unknown>();

  const get = vi.fn(async (keys?: string | string[] | Record<string, unknown> | null) => {
    if (keys === undefined || keys === null) {
      return Object.fromEntries(store.entries());
    }
    if (typeof keys === 'string') {
      return store.has(keys) ? { [keys]: store.get(keys) } : {};
    }
    if (Array.isArray(keys)) {
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        if (store.has(k)) out[k] = store.get(k);
      }
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const [k, def] of Object.entries(keys)) {
      out[k] = store.has(k) ? store.get(k) : def;
    }
    return out;
  });

  const set = vi.fn(async (items: Record<string, unknown>) => {
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const [k, v] of Object.entries(items)) {
      const oldValue = store.get(k);
      store.set(k, v);
      changes[k] = { oldValue, newValue: v };
    }
    for (const listener of listeners) {
      listener(changes, areaName);
    }
  });

  const remove = vi.fn(async (keys: string | string[]) => {
    const list = Array.isArray(keys) ? keys : [keys];
    const changes: Record<string, chrome.storage.StorageChange> = {};
    for (const k of list) {
      if (store.has(k)) {
        const oldValue = store.get(k);
        store.delete(k);
        changes[k] = { oldValue, newValue: undefined };
      }
    }
    if (Object.keys(changes).length > 0) {
      for (const listener of listeners) {
        listener(changes, areaName);
      }
    }
  });

  const clear = vi.fn(async () => {
    store.clear();
  });

  return { store, get, set, remove, clear };
}

export function installChromeMock() {
  const storageListeners = new Set<StorageChangeListener>();
  const local = createMemoryArea('local', storageListeners);
  const session = createMemoryArea('session', storageListeners);

  const mockChrome = {
    storage: {
      local,
      session,
      onChanged: {
        addListener: vi.fn((fn: StorageChangeListener) => storageListeners.add(fn)),
        removeListener: vi.fn((fn: StorageChangeListener) => storageListeners.delete(fn)),
      },
    },
    runtime: {
      id: 'mmiklkblpnbgbfefbgdlojnmfmnbblip',
      lastError: undefined as { message?: string } | undefined,
      sendMessage: vi.fn((_msg: unknown, cb?: () => void): Promise<unknown> => {
        cb?.();
        return Promise.resolve(undefined);
      }),
      onInstalled: { addListener: vi.fn(), removeListener: vi.fn() },
      onStartup: { addListener: vi.fn(), removeListener: vi.fn() },
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      onMessageExternal: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    sidePanel: {
      setPanelBehavior: vi.fn(async () => undefined),
      open: vi.fn(async () => undefined),
    },
    contextMenus: {
      removeAll: vi.fn((cb?: () => void) => cb?.()),
      create: vi.fn(),
      onClicked: { addListener: vi.fn() },
    },
    commands: {
      onCommand: { addListener: vi.fn() },
    },
    action: {
      setBadgeText: vi.fn(async () => undefined),
      setBadgeBackgroundColor: vi.fn(async () => undefined),
      setBadgeTextColor: vi.fn(async () => undefined),
    },
    tabs: {
      query: vi.fn(async () => [] as chrome.tabs.Tab[]),
      get: vi.fn(async (tabId: number) => ({ id: tabId, url: 'https://example.com' }) as chrome.tabs.Tab),
      sendMessage: vi.fn(),
      create: vi.fn(),
      onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
      onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
      onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    scripting: {
      executeScript: vi.fn(async () => []),
    },
    windows: {
      getCurrent: vi.fn(async () => ({ id: 1 })),
    },
  };

  Object.defineProperty(globalThis, 'chrome', {
    value: mockChrome,
    writable: true,
    configurable: true,
  });

  return mockChrome;
}
