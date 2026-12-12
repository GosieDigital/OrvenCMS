import { describe, expect, it } from 'vitest';
import type { UserConfig } from 'vite';
import viteConfig from '../vite.config';

/**
 * The fail-closed production checks (`isProductionRuntime` in server/config.server.ts) rely on
 * this define: a build made with NODE_ENV=development turns import.meta.env.PROD off, so without
 * it such a build would serve the unauthenticated demo when ORVEN_SHOWCASE_MODE is missing.
 * The E2E start-up specs cannot see this, because their build runs without NODE_ENV=development.
 */
async function resolve(command: 'build' | 'serve'): Promise<UserConfig> {
  if (typeof viteConfig !== 'function') throw new Error('vite.config.ts must export a function');
  return await viteConfig({ command, mode: 'production' });
}

describe('vite.config.ts ORVEN_PRODUCTION_BUILD define', () => {
  it('is true for every build', async () => {
    const config = await resolve('build');
    expect(config.define?.['import.meta.env.ORVEN_PRODUCTION_BUILD']).toBe('true');
  });

  it('is false on the dev server', async () => {
    const config = await resolve('serve');
    expect(config.define?.['import.meta.env.ORVEN_PRODUCTION_BUILD']).toBe('false');
  });
});
