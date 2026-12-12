/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Set by vite.config.ts from ORVEN_RUNTIME: which React runtime this build uses. */
  readonly VITE_ORVEN_RUNTIME: 'react' | 'redact';
  /**
   * Set by vite.config.ts: true in every `vite build` output, whatever `NODE_ENV` was during the
   * build. Undefined on the dev server and in Vitest.
   */
  readonly ORVEN_PRODUCTION_BUILD?: boolean;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
