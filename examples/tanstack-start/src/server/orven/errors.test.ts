import { describe, expect, it } from 'vitest';
import { OrvenApiError } from '@orven/sdk';
import { SESSION_EXPIRED_MESSAGE, defaultFieldName, rethrowSafe, toServiceFailure } from './errors';
import { draftFieldName } from './content-mapping';

function apiError(
  status: number,
  code: string,
  detail: string,
  issues?: { path: (string | number)[]; message: string }[],
  extra: { reason?: string; details?: { field?: string; currentRevision?: number } } = {},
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
      ...extra,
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

  it('maps conflicts by their stable reason, never by the message text', () => {
    const slug = (reason: string, detail: string) =>
      toServiceFailure(
        apiError(409, 'conflict', detail, undefined, { reason, details: { field: 'slug' } }),
        draftFieldName,
      );
    expect(slug('slug_taken', 'anything')).toEqual({
      ok: false,
      code: 'validation',
      message: 'Another entry already uses this slug.',
      fieldErrors: { slug: 'Another entry already uses this slug.' },
    });
    expect(slug('published_slug_taken', 'anything')).toMatchObject({
      code: 'validation',
      fieldErrors: { slug: 'A published entry already uses this slug.' },
    });
    expect(
      toServiceFailure(
        apiError(409, 'conflict', 'x', undefined, {
          reason: 'stale_revision',
          details: { currentRevision: 3 },
        }),
      ),
    ).toMatchObject({ code: 'conflict', message: expect.stringContaining('Someone else changed') });
    expect(
      toServiceFailure(apiError(409, 'conflict', 'x', undefined, { reason: 'media_in_use' })),
    ).toMatchObject({ code: 'conflict', message: expect.stringContaining('used by content') });
  });

  it('no longer guesses from the message: a slug-like text without a reason is a conflict', () => {
    expect(
      toServiceFailure(apiError(409, 'conflict', 'Slug already in use'), draftFieldName),
    ).toEqual({ ok: false, code: 'conflict', message: 'Slug already in use' });
  });

  it('maps auth, permission and missing resources', () => {
    expect(
      toServiceFailure(apiError(401, 'unauthenticated', 'Authentication required')),
    ).toMatchObject({ code: 'unauthorized', message: SESSION_EXPIRED_MESSAGE });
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
