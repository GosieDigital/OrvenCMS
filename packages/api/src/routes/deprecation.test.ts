import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PUBLISH_REVISION_DEPRECATION_LINK,
  PUBLISH_REVISION_MIGRATION_URL,
  deprecationHeader,
} from './helpers.js';

const REPOSITORY_BLOB = 'https://github.com/GosieDigital/OrvenCMS/blob/main/';

describe('D12 deprecation link (RFC 9745, RFC 8288)', () => {
  it('points at the migration guide that exists in this repository', () => {
    expect(PUBLISH_REVISION_MIGRATION_URL.startsWith(REPOSITORY_BLOB)).toBe(true);
    const path = PUBLISH_REVISION_MIGRATION_URL.slice(REPOSITORY_BLOB.length);
    expect(path).toBe('docs/guides/publish-revision-migration.md');
    const root = new URL('../../../../', import.meta.url);
    expect(existsSync(fileURLToPath(new URL(path, root)))).toBe(true);
  });

  it('is a valid link-value with rel="deprecation"', () => {
    // link-value = "<" URI-Reference ">" *( OWS ";" OWS link-param )
    expect(PUBLISH_REVISION_DEPRECATION_LINK).toMatch(
      /^<https:\/\/[^\s<>]+>(\s*;\s*[a-z]+="[^"]*")+$/,
    );
    expect(PUBLISH_REVISION_DEPRECATION_LINK).toContain(`<${PUBLISH_REVISION_MIGRATION_URL}>`);
    expect(PUBLISH_REVISION_DEPRECATION_LINK).toContain('; rel="deprecation"');
    expect(() => new URL(PUBLISH_REVISION_MIGRATION_URL)).not.toThrow();
  });

  it('is documented in OpenAPI next to the Deprecation header', () => {
    expect(Object.keys(deprecationHeader)).toEqual(['Deprecation', 'Link']);
    expect(deprecationHeader.Link.schema.example).toBe(PUBLISH_REVISION_DEPRECATION_LINK);
  });
});
