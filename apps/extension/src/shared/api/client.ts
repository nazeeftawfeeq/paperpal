// API client for Chrome extension — authenticates with ExtensionToken ("Authorization: Token <raw_token>")
import axios, { AxiosInstance } from 'axios';
import { API_BASE } from '../config';
import { User } from '../types/api';

export const STORAGE_KEYS = {
  TOKEN: 'extensionToken',
  USER: 'user',
} as const;

// Legacy JWT storage keys cleared on connect/disconnect so old tokens never linger.
const LEGACY_AUTH_KEYS = ['access', 'refresh'] as const;

// Create axios instance
export const api: AxiosInstance = axios.create({
  baseURL: API_BASE,
});

// Token storage helpers using chrome.storage.local
const getToken = async (): Promise<string | null> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.TOKEN]);
  const raw = result[STORAGE_KEYS.TOKEN];
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
};

const getStoredUser = async (): Promise<User | null> => {
  const result = await chrome.storage.local.get([STORAGE_KEYS.USER]);
  return (result[STORAGE_KEYS.USER] as User | undefined) ?? null;
};

const setAuth = async (token: string, user: User | null): Promise<void> => {
  await chrome.storage.local.remove([...LEGACY_AUTH_KEYS]);
  await chrome.storage.local.set({
    [STORAGE_KEYS.TOKEN]: token.trim(),
    [STORAGE_KEYS.USER]: user,
  });
};

const clearAuth = async (): Promise<void> => {
  await chrome.storage.local.remove([
    STORAGE_KEYS.TOKEN,
    STORAGE_KEYS.USER,
    ...LEGACY_AUTH_KEYS,
  ]);
};

export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as { detail?: unknown; error?: unknown } | undefined;
    if (typeof data?.detail === 'string' && data.detail.trim()) return data.detail;
    if (typeof data?.error === 'string' && data.error.trim()) return data.error;
    if (error.response?.status === 401) {
      return 'Your extension connection was revoked or expired. Please reconnect.';
    }
    if (error.response?.status === 429) {
      return 'Too many requests. Please wait a moment and try again.';
    }
    if (!error.response) {
      return 'Could not reach the PaperPal server. Check your connection and try again.';
    }
  }
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

// Request interceptor: attach ExtensionToken bearer header
api.interceptors.request.use(async (config) => {
  // Respect an explicit Authorization header passed by connectWithToken() validation
  if (!config.headers.Authorization) {
    const token = await getToken();
    if (token) {
      config.headers.Authorization = `Token ${token}`;
    }
  }
  return config;
});

// Response interceptor: clear local auth if the server rejects the token (e.g. revoked on web)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const hadStoredToken = await getToken();
      const sentHeader = String(error.config?.headers?.Authorization ?? '');
      // Only clear stored auth when the rejected request actually used the stored token
      if (hadStoredToken && sentHeader === `Token ${hadStoredToken}`) {
        await clearAuth();
      }
    }
    return Promise.reject(error);
  }
);

// Auth API
export const authApi = {
  /**
   * Verify a freshly minted or pasted one-time extension token against /accounts/me/
   * before persisting it to chrome.storage.local.
   */
  connectWithToken: async (rawToken: string): Promise<User> => {
    const token = rawToken.trim();
    if (!token) {
      throw new Error('Please enter a valid connection token.');
    }
    const response = await api.get<User>('/accounts/me/', {
      headers: { Authorization: `Token ${token}` },
    });
    const user = response.data;
    await setAuth(token, user);
    return user;
  },

  /**
   * Revoke the current extension token on the server and clear local credentials.
   * Always clears local storage even if the token was already revoked or the server is unreachable.
   */
  disconnect: async (): Promise<void> => {
    const token = await getToken();
    try {
      if (token) {
        await api.delete('/accounts/extension-token/', {
          headers: { Authorization: `Token ${token}` },
        });
      }
    } catch {
      // Token may already be revoked server-side or backend unreachable; still clear locally.
    } finally {
      await clearAuth();
    }
  },

  getCurrentUser: async (): Promise<User> => {
    const response = await api.get<User>('/accounts/me/');
    await chrome.storage.local.set({ [STORAGE_KEYS.USER]: response.data });
    return response.data;
  },
};

// Library API
export const libraryApi = {
  searchDocuments: async (query: string) => {
    const response = await api.post('/library/documents/semantic_search/', {
      query,
      limit: 10,
      include_web_clips: true,
    });
    return response.data;
  },

  clipFromWeb: async (pageData: { url: string; title: string; content: string; metadata: any }) => {
    const response = await api.post('/library/documents/clip_from_web/', pageData);
    return response.data;
  },

  // WebClip endpoints
  getWebClips: async () => {
    const response = await api.get('/library/web-clips/');
    return response.data;
  },

  getWebClip: async (id: number) => {
    const response = await api.get(`/library/web-clips/${id}/`);
    return response.data;
  },

  deleteWebClip: async (id: number) => {
    const response = await api.delete(`/library/web-clips/${id}/`);
    return response.data;
  },

  getWebClipChatHistory: async (id: number) => {
    const response = await api.get(`/library/web-clips/${id}/chat_history/`);
    return response.data;
  },

  getWebClipByUrl: async (url: string) => {
    const response = await api.get(`/library/web-clips/?url=${encodeURIComponent(url)}`);
    return response.data;
  },

  getDocuments: async () => {
    // Use view=all to get all documents including those in nested folders
    const response = await api.get('/library/documents/?view=all');
    return response.data;
  },
};

// AI API
export const aiApi = {
  chatWithContent: async (
    pageData: { url: string; title: string; content: string; metadata: any },
    query: string,
    includeLibrary = true
  ) => {
    const response = await api.post('/library/ai-conversations/chat_with_content/', {
      url: pageData.url,
      title: pageData.title,
      content: pageData.content,
      metadata: pageData.metadata,
      query,
      include_library: includeLibrary,
    });
    return response.data;
  },
};

// Citations API
export const citationsApi = {
  generateCitation: async (data: {
    url: string;
    title: string;
    author?: string;
    publication_date?: string;
    access_date: string;
    style: string;
  }) => {
    const response = await api.post('/library/citations/generate-web/', data);
    return response.data;
  },
};

// Export storage helpers for background/UI components
export const storage = {
  getToken,
  getStoredUser,
  setAuth,
  clearAuth,
};
