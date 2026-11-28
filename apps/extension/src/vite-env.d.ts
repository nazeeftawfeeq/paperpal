/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_WEB_URL?: string;
  readonly VITE_EXTERNALLY_CONNECTABLE_ORIGINS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
