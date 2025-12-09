// API client adapted for Chrome extension (uses chrome.storage instead of localStorage)
import axios, { AxiosInstance } from 'axios';

const API_BASE = 'http://127.0.0.1:8000/api/v1';

// Create axios instance
export const api: AxiosInstance = axios.create({
  baseURL: API_BASE
});

// Token management using chrome.storage
const getAccessToken = async (): Promise<string | null> => {
  const result = await chrome.storage.local.get(['access']);
  return result.access || null;
};

const getRefreshToken = async (): Promise<string | null> => {
  const result = await chrome.storage.local.get(['refresh']);
  return result.refresh || null;
};

const setTokens = async (access: string, refresh?: string) => {
  await chrome.storage.local.set({ access });
  if (refresh) {
    await chrome.storage.local.set({ refresh });
  }
};

const clearTokens = async () => {
  await chrome.storage.local.remove(['access', 'refresh', 'user']);
};

// JWT decode helper
const decode = (token: string): { exp?: number } | null => {
  try {
    const [, payload] = token.split('.');
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    return JSON.parse(json);
  } catch {
    return null;
  }
};

// Token refresh logic (single-flight pattern)
let refreshPromise: Promise<string> | null = null;

const refreshAccessToken = async (): Promise<string> => {
  if (refreshPromise) return refreshPromise;

  const refresh = await getRefreshToken();
  if (!refresh) {
    await clearTokens();
    throw new Error('No refresh token');
  }

  refreshPromise = (async () => {
    try {
      const response = await axios.post(`${API_BASE}/accounts/token/refresh/`, { refresh });
      const newAccess = response.data.access;
      await setTokens(newAccess);
      return newAccess;
    } catch (error) {
      await clearTokens();
      throw error;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
};

// Ensure we have a fresh access token
const ensureFreshAccess = async (): Promise<string | null> => {
  const token = await getAccessToken();
  if (!token) return null;

  const payload = decode(token);
  if (!payload?.exp) return token;

  const now = Math.floor(Date.now() / 1000);
  const timeUntilExpiry = payload.exp - now;

  // Refresh if expiring in < 5 minutes
  if (timeUntilExpiry < 300) {
    try {
      return await refreshAccessToken();
    } catch {
      return null;
    }
  }

  return token;
};

// Request interceptor: attach JWT token
api.interceptors.request.use(async (config) => {
  const url = config.url ?? '';
  const isAuthEndpoint = url.includes('/accounts/token/') || url.includes('/accounts/register/');

  if (!isAuthEndpoint) {
    const token = await ensureFreshAccess();
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }

  return config;
});

// Response interceptor: retry on 401
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    if (!originalRequest || originalRequest._retry) {
      return Promise.reject(error);
    }

    if (error.response?.status === 401) {
      originalRequest._retry = true;
      try {
        const newAccess = await refreshAccessToken();
        originalRequest.headers.Authorization = `Bearer ${newAccess}`;
        return api.request(originalRequest);
      } catch {
        await clearTokens();
        return Promise.reject(error);
      }
    }

    return Promise.reject(error);
  }
);

// Auth API
export const authApi = {
  login: async (username: string, password: string) => {
    const response = await axios.post(`${API_BASE}/accounts/token/`, { username, password });
    const { access, refresh } = response.data;
    await setTokens(access, refresh);
    return response.data;
  },

  logout: async () => {
    await clearTokens();
  },

  getCurrentUser: async () => {
    const response = await api.get('/accounts/me/');
    await chrome.storage.local.set({ user: response.data });
    return response.data;
  }
};

// Library API
export const libraryApi = {
  searchDocuments: async (query: string) => {
    const response = await api.post('/library/documents/semantic_search/', {
      query,
      limit: 10,
      include_web_clips: true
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
  }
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
      include_library: includeLibrary
    });
    return response.data;
  }
};

// Citations API
export const citationsApi = {
  generateCitation: async (data: { url: string; title: string; author?: string; publication_date?: string; access_date: string; style: string }) => {
    const response = await api.post('/library/citations/generate-web/', data);
    return response.data;
  }
};

// Export storage helpers for components
export const storage = {
  getAccessToken,
  getRefreshToken,
  setTokens,
  clearTokens
};
