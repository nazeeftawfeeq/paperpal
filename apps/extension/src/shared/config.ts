const stripTrailingSlash = (url: string) => url.replace(/\/+$/, '');

export const API_BASE = stripTrailingSlash(
  import.meta.env.VITE_API_BASE || 'http://127.0.0.1:8000/api/v1'
);

export const WEB_URL = stripTrailingSlash(
  import.meta.env.VITE_WEB_URL || 'http://localhost:5173'
);
