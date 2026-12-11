/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set by vite.config.ts from ORVEN_RUNTIME: which React runtime this build uses. */
  readonly VITE_ORVEN_RUNTIME: 'react' | 'redact';
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
