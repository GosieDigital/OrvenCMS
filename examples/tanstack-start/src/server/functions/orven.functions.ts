import { createServerFn } from '@tanstack/react-start';
import { notFound } from '@tanstack/react-router';
import { OrvenApiError } from '@orven/sdk';
import { z } from 'zod';
import { ENTRY_INTENTS, ORVEN_STATUSES } from '../../lib/orven';
import { getConnectedConfig, resolveOrvenContext } from '../orven/client.server';
import type { OrvenContext } from '../orven/client.server';
import { rethrowSafe, toServiceFailure } from '../orven/errors';
import { endSessionIfSignedOut, endSessionIfUnauthorized } from '../orven/guard.server';
import {
  changeEntry,
  deleteMedia,
  getEntry,
  getOverview,
  listContentTypes,
  listEntries,
  listMedia,
  saveEntry,
  updateMediaAlt,
  uploadMedia,
} from '../orven/orven.service';

/**
 * Connected-mode server functions: the RPC edge. Each validates its input with Zod, resolves the
 * request's OrvenCMS context on the server (the visitor's own session, and the organization
 * cookie checked against their memberships) and calls one service as that visitor. The session
 * never leaves this process.
 *
 * Reads throw client-safe errors (route error boundaries show them); writes return
 * `ServiceResult` so forms can show field errors. Both turn a missing or expired session into a
 * sign-in redirect.
 */

const id = z.uuid();

async function read<T>(run: (ctx: OrvenContext) => Promise<T>): Promise<T> {
  try {
    return await run(await resolveOrvenContext());
  } catch (error) {
    endSessionIfSignedOut(error);
    if (error instanceof OrvenApiError && error.status === 404) throw notFound();
    return rethrowSafe(error);
  }
}

async function write<T extends { ok: boolean }>(run: (ctx: OrvenContext) => Promise<T>) {
  let result: T;
  try {
    result = await run(await resolveOrvenContext());
  } catch (error) {
    endSessionIfSignedOut(error);
    // resolveOrvenContext failures (server down) as a ServiceFailure.
    return toServiceFailure(error);
  }
  // Outside the try: the redirect it throws must reach the caller.
  return endSessionIfUnauthorized(result);
}

export const getOrvenOverviewFn = createServerFn({ method: 'GET' }).handler(() =>
  read((ctx) => getOverview(ctx, new URL(getConnectedConfig().apiUrl).host)),
);

export const listOrvenContentTypesFn = createServerFn({ method: 'GET' }).handler(() =>
  read(listContentTypes),
);

export const listOrvenEntriesFn = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      contentType: z.string().min(1).max(64),
      status: z.enum(ORVEN_STATUSES).optional(),
      cursor: id.optional(),
      limit: z.number().int().min(1).max(200).default(50),
    }),
  )
  .handler(({ data }) => read((ctx) => listEntries(ctx, data)));

export const getOrvenEntryFn = createServerFn({ method: 'GET' })
  .validator(z.object({ id }))
  .handler(({ data }) => read((ctx) => getEntry(ctx, data.id)));

const saveBase = {
  id: id.optional(),
  contentType: z.string().min(1).max(64),
  revision: z.number().int().min(1).optional(),
  intent: z.enum(ENTRY_INTENTS),
};

export const saveOrvenEntryFn = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('kind', [
      z.object({
        ...saveBase,
        kind: z.literal('draft'),
        // Shape and size only; the service validates the content with its own messages.
        draft: z.object({
          title: z.string().max(300),
          slug: z.string().max(120),
          excerpt: z.string().max(10_000),
          body: z.string().max(200_000),
          coverImageId: id.nullable(),
          seoTitle: z.string().max(1000),
          seoDescription: z.string().max(1000),
        }),
        bodyChanged: z.boolean(),
      }),
      z.object({
        ...saveBase,
        kind: z.literal('basics'),
        draft: z.object({ title: z.string().max(300), slug: z.string().max(120) }),
      }),
    ]),
  )
  .handler(({ data }) => write((ctx) => saveEntry(ctx, data)));

export const changeOrvenEntryFn = createServerFn({ method: 'POST' })
  .validator(
    z.discriminatedUnion('action', [
      z.object({ id, action: z.literal('publish'), revision: z.number().int().positive() }),
      z.object({ id, action: z.enum(['unpublish', 'delete']) }),
    ]),
  )
  .handler(({ data }) => write((ctx) => changeEntry(ctx, data)));

export const listOrvenMediaFn = createServerFn({ method: 'GET' })
  .validator(z.object({ cursor: id.optional() }))
  .handler(({ data }) => read((ctx) => listMedia(ctx, data)));

export const uploadOrvenMediaFn = createServerFn({ method: 'POST' })
  .validator((data: unknown) => {
    if (!(data instanceof FormData)) throw new Error('Expected multipart form data.');
    const file = data.get('file');
    if (!(file instanceof File)) throw new Error('Attach a file.');
    return { file, alt: String(data.get('alt') ?? '').slice(0, 300) };
  })
  .handler(({ data }) => write((ctx) => uploadMedia(ctx, data)));

export const updateOrvenMediaFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id, alt: z.string().max(300) }))
  .handler(({ data }) => write((ctx) => updateMediaAlt(ctx, data)));

export const deleteOrvenMediaFn = createServerFn({ method: 'POST' })
  .validator(z.object({ id }))
  .handler(({ data }) => write((ctx) => deleteMedia(ctx, data)));
