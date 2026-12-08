import type { ViteUserConfig } from 'vitest/config';

export declare const SOURCE_CONDITION: '@orven/source';
export declare function defineOrvenVitestConfig(
  overrides?: ViteUserConfig,
  options?: { kind?: 'unit' | 'integration' },
): ViteUserConfig;
