// Shared Vitest preset. Resolves workspace packages to their TypeScript sources
// via the "@orven/source" export condition, so tests never depend on stale builds.
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';

export const SOURCE_CONDITION = '@orven/source';

const UNIT_INCLUDE = ['src/**/*.test.ts', 'src/**/*.test.tsx', 'test/**/*.test.ts'];
const INTEGRATION_PATTERN = '**/*.integration.test.ts';

/**
 * @param {import('vitest/config').ViteUserConfig} [overrides]
 * @param {{ kind?: 'unit' | 'integration' }} [options]
 *   `unit` (default) excludes `*.integration.test.ts`; `integration` runs only those,
 *   sequentially and with longer timeouts (they talk to PostgreSQL).
 */
export function defineOrvenVitestConfig(overrides = {}, options = {}) {
  const integration = options.kind === 'integration';
  const base = defineConfig({
    // Vite's default conditions plus ours. `import`/`require` are added by Vite
    // per import kind, so they must not be listed here.
    resolve: {
      conditions: [SOURCE_CONDITION, 'module', 'browser', 'development|production'],
    },
    ssr: {
      resolve: {
        conditions: [SOURCE_CONDITION, 'module', 'node', 'development|production'],
      },
    },
    test: {
      environment: 'node',
      include: integration
        ? [`src/${INTEGRATION_PATTERN}`, `test/${INTEGRATION_PATTERN}`]
        : UNIT_INCLUDE,
      exclude: integration
        ? configDefaults.exclude
        : [...configDefaults.exclude, INTEGRATION_PATTERN],
      passWithNoTests: false,
      restoreMocks: true,
      unstubEnvs: true,
      testTimeout: integration ? 30_000 : 5_000,
      hookTimeout: integration ? 60_000 : 10_000,
      fileParallelism: !integration,
    },
  });
  return mergeConfig(base, overrides);
}
