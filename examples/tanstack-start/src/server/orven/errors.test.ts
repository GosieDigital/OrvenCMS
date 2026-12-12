import { describe, expect, it } from 'vitest';
import { OrvenApiError } from '@orven/sdk';
import { defaultFieldName, rethrowSafe, toServiceFailure } from './errors';
import { draftFieldName } from './content-mapping';

function apiError(
  status: number,
  code: string,
  detail: string,
  issues?: { path: (string | number)[]; message: string }[],
) {
  return new OrvenApiError(
    status,
    {
      type: `urn:orven:problem:${code}`,
      title: code,
      status,
      detail,
      code,
      ...(issues && { issues }),
    },
    `HTTP ${String(status)}`,
  );
}

describe('toServiceFailure', () => {
  it('maps validation issues to form fields', () => {
    const failure = toServiceFailure(
      apiError(422, 'validation_failed', 'Invalid content', [
        { path: ['data', 'seo', 'metaTitle'], message: 'Too long' },
        { path: ['data', 'body'], message: 'Body is required' },
        { path: ['data', 'body'], message: 'second message is ignored' },
      ]),
      draftFieldName,
    );
    expect(failure).toEqual({
      ok: false,
      code: 'validation',
      message: 'Invalid content',
      fieldErrors: { seoTitle: 'Too long', body: 'Body is required' },
    });
  });

  it('separates slug conflicts from stale revisions', () => {
    expect(
      toServiceFailure(apiError(409, 'conflict', 'Slug already in use'), draftFieldName),
    ).toEqual({
      ok: false,
      code: 'validation',
      message: 'Slug already in use',
      fieldErrors: { slug: 'Slug already in use' },
    });
    expect(
      toServiceFailure(
        apiError(409, 'conflict', 'The entry was changed by someone else; reload and retry'),
      ),
    ).toMatchObject({ code: 'conflict' });
  });

  it('maps auth, permission and missing resources', () => {
    expect(
      toServiceFailure(apiError(401, 'unauthenticated', 'Authentication required')),
    ).toMatchObject({
      code: 'unauthorized',
      message: expect.stringContaining('ORVEN_TOKEN'),
    });
    expect(toServiceFailure(apiError(403, 'forbidden', 'Missing permission'))).toMatchObject({
      code: 'forbidden',
      message: 'Missing permission',
    });
    expect(toServiceFailure(apiError(404, 'not_found', 'Not found'))).toMatchObject({
      code: 'not_found',
    });
    expect(toServiceFailure(apiError(503, 'unavailable', 'down'))).toMatchObject({
      code: 'unavailable',
      message: 'OrvenCMS answered with status 503.',
    });
  });

  it('never passes low-level network errors through', () => {
    const failure = toServiceFailure(new TypeError('connect ECONNREFUSED 10.0.0.7:4000'));
    expect(failure.code).toBe('unavailable');
    expect(failure.message).not.toContain('10.0.0.7');
  });

  it('rethrowSafe hides internals', () => {
    expect(() => rethrowSafe(new Error('postgres://user:pw@db'))).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('postgres') }),
    );
  });
});

describe('field names', () => {
  it('strips the data prefix', () => {
    expect(defaultFieldName(['data', 'seo', 'metaTitle'])).toBe('seo.metaTitle');
    expect(defaultFieldName(['title'])).toBe('title');
    expect(defaultFieldName([])).toBeUndefined();
  });

  it('maps API paths to editor fields', () => {
    expect(draftFieldName(['data', 'coverImage', 'id'])).toBe('coverImageId');
    expect(draftFieldName(['data', 'seo', 'metaDescription'])).toBe('seoDescription');
    expect(draftFieldName(['slug'])).toBe('slug');
  });
});
