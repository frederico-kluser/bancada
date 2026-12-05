/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "1" serves the in-browser mock API instead of the real server. */
  readonly VITE_MOCK?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
