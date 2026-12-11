import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateOpenApiDocument } from './openapi.js';

/**
 * Contract snapshot (ARC-07, P3-14). `packages/api/openapi.json` is the
 * reviewed HTTP contract. Any change to routes, schemas or responses changes
 * the generated document, and this test fails until the committed file is
 * updated in the same pull request, so contract changes show up in the diff.
 *
 * Update after an intended change: `pnpm --filter @orven/api test -u`
 */
describe('OpenAPI contract snapshot', () => {
  it('matches the committed openapi.json', async () => {
    // Without this check a deleted snapshot would be silently re-created
    // wherever Vitest does not detect CI (Turborepo strict env mode may hide CI).
    expect(
      existsSync(new URL('../openapi.json', import.meta.url)),
      'packages/api/openapi.json is missing: restore it from git, then update it with `pnpm --filter @orven/api test -u`',
    ).toBe(true);
    const document = `${JSON.stringify(generateOpenApiDocument(), null, 2)}\n`;
    await expect(document).toMatchFileSnapshot('../openapi.json');
  });
});
