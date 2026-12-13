/**
 * Opt-in live suite: sign-in, sessions and the showcase services against a real, self-hosted
 * OrvenCMS server, as a real user.
 *
 * Skipped unless these are set (a local account; see docs/AUTHENTICATION.md):
 *   ORVEN_LIVE_API_URL=http://localhost:4000 ORVEN_LIVE_EMAIL=... ORVEN_LIVE_PASSWORD=... \
 *     pnpm test:live
 *
 * It writes (one blog post and one image, both deleted at the end) and signs in a few times
 * (OrvenCMS allows 10 logins per IP per 15 minutes), so it refuses any host other than
 * localhost unless ORVEN_LIVE_ALLOW_REMOTE=1. Never point it at production.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { OrvenClient } from '@orven/sdk';
import { buildOrvenClient, selectOrvenContext } from './client.server';
import type { OrvenContext } from './client.server';
import { isSessionEnded, signIn, signOut } from './auth.server';
import type { StoredSession } from './session.server';
import {
  changeEntry,
  deleteMedia,
  getEntry,
  listEntries,
  listMedia,
  saveEntry,
  uploadMedia,
} from './orven.service';
import { prerequisitesRequired } from '../../../e2e/prerequisites';

const apiUrl = process.env.ORVEN_LIVE_API_URL;
const email = process.env.ORVEN_LIVE_EMAIL;
const password = process.env.ORVEN_LIVE_PASSWORD;
const enabled = Boolean(apiUrl && email && password);

// Skipped without the variables, except in a CI job that must run it (ORVEN_E2E_STRICT=true):
// there a missing variable fails instead of reporting a green, empty suite.
if (!enabled && prerequisitesRequired()) {
  throw new Error(
    'The live suite needs ORVEN_LIVE_API_URL, ORVEN_LIVE_EMAIL and ORVEN_LIVE_PASSWORD (ORVEN_E2E_STRICT=true).',
  );
}

if (enabled && apiUrl) {
  const host = new URL(apiUrl).hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!local && process.env.ORVEN_LIVE_ALLOW_REMOTE !== '1') {
    throw new Error(
      `The live suite writes data and only runs against localhost. Set ORVEN_LIVE_ALLOW_REMOTE=1 to target ${host}.`,
    );
  }
}

/** A 1×1 PNG. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
);

const config = { apiUrl: apiUrl ?? '' };

describe.skipIf(!enabled)('live OrvenCMS sign-in', () => {
  it('rejects a wrong password without starting a session', async () => {
    const result = await signIn(config, {
      email: email ?? '',
      password: `${password ?? ''}-wrong`,
    });
    expect(result).toMatchObject({ ok: false, code: 'unauthorized' });
  });

  it('signs in, acts as the user, and signs out on the server', async () => {
    const result = await signIn(config, { email: email ?? '', password: password ?? '' });
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    expect(result.user.email).toBe(email?.toLowerCase());
    const client = buildOrvenClient(config, { session: result.session });
    const session = await client.auth.session();
    expect(session).toMatchObject({ authMethod: 'session', user: { id: result.user.id } });

    // An organization the user is not a member of answers 404, like one that does not exist.
    const foreign = await client.organizations
      .get('01a00000-0000-7000-8000-0000000000ff')
      .catch((caught: unknown) => caught);
    expect(foreign).toMatchObject({ status: 404 });

    // Unsafe requests need the session's CSRF token: a forged one cannot even log out.
    const forged = { ...result.session, csrfToken: 'x'.repeat(43) };
    expect(await signOut(config, forged)).toEqual({ outcome: 'unconfirmed' });
    expect((await client.auth.session()).user.id).toBe(result.user.id);

    expect(await signOut(config, result.session)).toEqual({ outcome: 'revoked' });
    const after = await client.auth.session().catch((caught: unknown) => caught);
    expect(isSessionEnded(after)).toBe(true);
  });
});

describe.skipIf(!enabled)('live OrvenCMS content', () => {
  let session: StoredSession;
  let client: OrvenClient;
  const slug = `showcase-live-${Date.now().toString(36)}`;
  let ctx: OrvenContext;
  let entryId: string | undefined;
  let mediaId: string | undefined;

  beforeAll(async () => {
    const result = await signIn(config, { email: email ?? '', password: password ?? '' });
    if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
    session = result.session;
    client = buildOrvenClient(config, { session });
  });

  afterAll(async () => {
    // Clean up even when a test failed half-way.
    if (entryId) await changeEntry(ctx, { id: entryId, action: 'delete' });
    if (mediaId) await deleteMedia(ctx, { id: mediaId });
    await signOut(config, session);
  });

  it('resolves an organization the user belongs to', async () => {
    ctx = await selectOrvenContext(
      client,
      { defaultOrganizationId: process.env.ORVEN_LIVE_ORGANIZATION_ID, locale: undefined },
      undefined,
    );
    expect(ctx.organizations.map((o) => o.id)).toContain(ctx.organization.id);
  });

  it('uploads an image', async () => {
    const result = await uploadMedia(ctx, {
      file: new File([PNG], 'live.png', { type: 'image/png' }),
      alt: 'Live test',
    });
    if (!result.ok) throw new Error(result.message);
    mediaId = result.asset.id;
    expect(result.asset).toMatchObject({ contentType: 'image/png', alt: 'Live test' });
    expect((await listMedia(ctx, {})).data.some((a) => a.id === mediaId)).toBe(true);
    // Public media may be embedded by other origins (the API's CORP fix).
    const file = await fetch(result.asset.url);
    expect(file.status).toBe(200);
    expect(file.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  });

  it('creates, updates and publishes a blog post; delivery serves it', async () => {
    const created = await saveEntry(ctx, {
      kind: 'draft',
      contentType: 'blogPost',
      intent: 'save',
      draft: {
        title: 'Live suite post',
        slug,
        excerpt: 'Created by the showcase live suite',
        body: '## Heading\n\nSome **bold** text and a [link](https://example.com).\n\n- one\n- two',
        coverImageId: mediaId ?? null,
        seoTitle: 'Live suite',
        seoDescription: '',
      },
      bodyChanged: true,
    });
    if (!created.ok) throw new Error(`${created.code}: ${created.message}`);
    entryId = created.entry.entry.id;
    expect(created.entry.entry.revision).toBe(1);

    const stale = await saveEntry(ctx, {
      kind: 'basics',
      id: entryId,
      contentType: 'blogPost',
      revision: 99,
      intent: 'save',
      draft: { title: 'Stale', slug },
    });
    expect(stale).toMatchObject({
      ok: false,
      code: 'conflict',
      message: expect.stringContaining('Someone else changed'),
    });

    const published = await saveEntry(ctx, {
      kind: 'basics',
      id: entryId,
      contentType: 'blogPost',
      revision: 1,
      intent: 'publish',
      draft: { title: 'Live suite post (edited)', slug },
    });
    if (!published.ok) throw new Error(`${published.code}: ${published.message}`);
    // The save makes revision 2; publishing is a write too and makes revision 3 (DB-01).
    expect(published.entry.entry).toMatchObject({
      status: 'published',
      revision: 3,
      publishedRevision: 3,
    });
    // Publishing from the list names the revision the user saw; an older one is refused.
    expect(await changeEntry(ctx, { id: entryId, action: 'publish', revision: 2 })).toMatchObject({
      ok: false,
      code: 'conflict',
      message: expect.stringContaining('Someone else changed'),
    });

    // The body survived the basics save, and round-trips to the same Markdown.
    const reloaded = await getEntry(ctx, entryId);
    expect(reloaded.draft?.body).toBe(
      '## Heading\n\nSome **bold** text and a [link](https://example.com).\n\n- one\n- two',
    );
    expect(reloaded.draft?.coverImageId).toBe(mediaId);

    const listed = await listEntries(ctx, {
      contentType: 'blogPost',
      status: 'published',
      limit: 200,
    });
    expect(listed.data.some((e) => e.id === entryId)).toBe(true);

    const delivered = await client.delivery.get(ctx.organization.id, 'blogPost', slug, {
      locale: ctx.locale,
    });
    expect(delivered.entry.title).toBe('Live suite post (edited)');
  });

  it('refuses to delete an image a post uses', async () => {
    if (!mediaId) throw new Error('upload failed');
    expect(await deleteMedia(ctx, { id: mediaId })).toMatchObject({
      ok: false,
      code: 'conflict',
      message: expect.stringContaining('used by content'),
    });
  });

  it('a duplicate slug lands on the slug field', async () => {
    const duplicate = await saveEntry(ctx, {
      kind: 'draft',
      contentType: 'blogPost',
      intent: 'save',
      draft: {
        title: 'Duplicate',
        slug,
        excerpt: '',
        body: 'Text',
        coverImageId: null,
        seoTitle: '',
        seoDescription: '',
      },
      bodyChanged: true,
    });
    expect(duplicate).toMatchObject({
      ok: false,
      code: 'validation',
      fieldErrors: { slug: 'Another entry already uses this slug.' },
    });
  });

  it('deletes the post, then the image', async () => {
    if (!entryId || !mediaId) throw new Error('setup failed');
    expect(await changeEntry(ctx, { id: entryId, action: 'delete' })).toEqual({
      ok: true,
      entry: null,
    });
    entryId = undefined;
    expect(await deleteMedia(ctx, { id: mediaId })).toEqual({ ok: true });
    mediaId = undefined;
  });
});
