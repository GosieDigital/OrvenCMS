import type { ContentEntryDto, ContentSchemaDto, ContentTypeDto, OrvenClient } from '@orven/sdk';
import {
  EDITABLE_CONTENT_TYPE,
  MEDIA_UPLOAD_LIMITS,
  connectedBasicsSchema,
  connectedDraftSchema,
} from '../../lib/orven';
import type {
  ConnectedBasics,
  ConnectedContentType,
  ConnectedDraft,
  ConnectedEntry,
  ConnectedMediaAsset,
  ConnectedOverview,
  EntryIntent,
  MediaAssetDto,
  PublicationStatus,
} from '../../lib/orven';
import type { ServiceResult } from '../services/errors';
import { fail } from '../services/errors';
import type { OrvenContext } from './client.server';
import { draftFieldName, draftToData, entryToConnected } from './content-mapping';
import { toServiceFailure } from './errors';

/**
 * Connected-mode use cases. Each takes the request's `OrvenContext` (SDK client + the
 * organization the server resolved) and calls the SDK as the signed-in visitor. Authorization is
 * the OrvenCMS server's job: every call is checked there against that user's memberships and
 * permissions.
 */

/**
 * The server's content schema. Not cached across requests: the API marks it `private`, and a
 * process-wide cache would be shared between visitors.
 */
function loadSchema(client: OrvenClient): Promise<ContentSchemaDto> {
  return client.content.schema();
}

/** True when the server's definition has the fields this editor maps. */
function isEditable(type: ContentTypeDto): boolean {
  if (type.name !== EDITABLE_CONTENT_TYPE) return false;
  const fields = new Map(type.fields.map((field) => [field.name, field.type]));
  return fields.get('body') === 'richText';
}

function toContentType(type: ContentTypeDto): ConnectedContentType {
  return {
    name: type.name,
    label: type.label,
    pluralLabel: type.pluralLabel ?? type.label,
    kind: type.kind === 'single' ? 'single' : 'collection',
    editable: isEditable(type),
  };
}

export async function listContentTypes(ctx: OrvenContext): Promise<ConnectedContentType[]> {
  const schema = await loadSchema(ctx.client);
  return schema.contentTypes.map(toContentType);
}

async function findContentType(ctx: OrvenContext, name: string) {
  const types = await listContentTypes(ctx);
  return types.find((type) => type.name === name);
}

export async function getOverview(ctx: OrvenContext, apiHost: string): Promise<ConnectedOverview> {
  const { client, organization } = ctx;
  const [access, types, media] = await Promise.all([
    client.access(organization.id),
    listContentTypes(ctx),
    client.media.list(organization.id, { limit: 200 }),
  ]);
  const PROBE = 200;
  const contentTypes = await Promise.all(
    types.map(async (type) => {
      // The API has no totals; count one page of up to 200 and say "more" when a cursor follows.
      const page = await client.content.entries.list(organization.id, {
        contentType: type.name,
        locale: ctx.locale,
        limit: PROBE,
      });
      return { ...type, count: page.data.length, more: page.nextCursor !== null };
    }),
  );
  return {
    organization,
    access,
    apiHost,
    contentTypes,
    media: { count: media.data.length, more: media.nextCursor !== null },
  };
}

export interface EntryListInput {
  contentType: string;
  status?: PublicationStatus | undefined;
  cursor?: string | undefined;
  limit: number;
}

export async function listEntries(ctx: OrvenContext, input: EntryListInput) {
  return ctx.client.content.entries.list(ctx.organization.id, {
    contentType: input.contentType,
    locale: ctx.locale,
    status: input.status,
    cursor: input.cursor,
    limit: input.limit,
  });
}

export async function getEntry(ctx: OrvenContext, id: string): Promise<ConnectedEntry> {
  const entry = await ctx.client.content.entries.get(ctx.organization.id, id);
  const type = await findContentType(ctx, entry.contentType);
  return entryToConnected(entry, type?.editable ?? false);
}

export type SaveEntryInput =
  | {
      kind: 'draft';
      id?: string | undefined;
      contentType: string;
      revision?: number | undefined;
      intent: EntryIntent;
      draft: ConnectedDraft;
      bodyChanged: boolean;
    }
  | {
      kind: 'basics';
      id?: string | undefined;
      contentType: string;
      revision?: number | undefined;
      intent: EntryIntent;
      draft: ConnectedBasics;
    };

/**
 * Creates or updates an entry, then publishes it when asked. Updates send `revision`, so a
 * concurrent change answers 409 instead of being overwritten.
 */
export async function saveEntry(
  ctx: OrvenContext,
  input: SaveEntryInput,
): Promise<ServiceResult<{ entry: ConnectedEntry }>> {
  const { client, organization } = ctx;
  let type: ConnectedContentType | undefined;
  try {
    type = await findContentType(ctx, input.contentType);
  } catch (error) {
    return toServiceFailure(error);
  }
  if (!type) return fail('not_found', `The content type "${input.contentType}" does not exist.`);
  if (input.kind === 'draft' && !type.editable) {
    return fail('validation', `This example edits only the fields of "${EDITABLE_CONTENT_TYPE}".`);
  }

  const parsed =
    input.kind === 'draft'
      ? connectedDraftSchema.safeParse(input.draft)
      : connectedBasicsSchema.safeParse(input.draft);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? '');
      if (key && !(key in fieldErrors)) fieldErrors[key] = issue.message;
    }
    return fail('validation', 'Check the highlighted fields.', fieldErrors);
  }

  try {
    let saved: ContentEntryDto;
    const existing = input.id ? await client.content.entries.get(organization.id, input.id) : null;
    if (existing && existing.contentType !== input.contentType) {
      return fail('validation', 'The entry belongs to another content type.');
    }

    let data = existing?.data;
    if (input.kind === 'draft') {
      const built = draftToData(input.draft, existing?.data ?? {}, {
        bodyChanged: existing === null || input.bodyChanged,
      });
      if (!built.ok) return fail('validation', 'Check the highlighted fields.', built.fieldErrors);
      data = built.data;
    }

    if (existing && input.id) {
      if (input.revision === undefined) return fail('validation', 'The revision is missing.');
      saved = await client.content.entries.update(organization.id, input.id, {
        revision: input.revision,
        title: input.draft.title.trim(),
        slug: input.draft.slug.trim(),
        ...(data && { data }),
      });
    } else {
      saved = await client.content.entries.create(organization.id, {
        contentType: input.contentType,
        locale: ctx.locale,
        title: input.draft.title.trim(),
        slug: input.draft.slug.trim(),
        ...(data && { data }),
      });
    }

    if (input.intent === 'publish') {
      saved = await client.content.entries.publish(organization.id, saved.id, {
        revision: saved.revision,
      });
    }
    return { ok: true, entry: entryToConnected(saved, type.editable) };
  } catch (error) {
    return toServiceFailure(error, draftFieldName);
  }
}

export type EntryAction = 'publish' | 'unpublish' | 'delete';

/** Publishing names the draft revision the user saw, so a newer draft is never published unseen. */
export type EntryChange =
  | { id: string; action: 'publish'; revision: number }
  | { id: string; action: 'unpublish' | 'delete' };

export async function changeEntry(
  ctx: OrvenContext,
  input: EntryChange,
): Promise<ServiceResult<{ entry: ContentEntryDto | null }>> {
  const { client, organization } = ctx;
  try {
    switch (input.action) {
      case 'publish':
        return {
          ok: true,
          entry: await client.content.entries.publish(organization.id, input.id, {
            revision: input.revision,
          }),
        };
      case 'unpublish':
        return {
          ok: true,
          entry: await client.content.entries.unpublish(organization.id, input.id),
        };
      case 'delete':
        await client.content.entries.delete(organization.id, input.id);
        return { ok: true, entry: null };
    }
  } catch (error) {
    return toServiceFailure(error);
  }
}

/**
 * Media for the browser. OrvenCMS serves files publicly at `/media/*` with
 * `Cross-Origin-Resource-Policy: cross-origin`, so the editor shows them straight from the API's
 * origin: `url` is absolute, and `previewUrl` is the same URL for images (null otherwise).
 */
export function toConnectedAsset(
  ctx: Pick<OrvenContext, 'client'>,
  asset: MediaAssetDto,
): ConnectedMediaAsset {
  const url = ctx.client.resolveUrl(asset.url);
  return { ...asset, url, previewUrl: asset.contentType.startsWith('image/') ? url : null };
}

export async function listMedia(ctx: OrvenContext, input: { cursor?: string | undefined }) {
  const page = await ctx.client.media.list(ctx.organization.id, {
    limit: 60,
    cursor: input.cursor,
  });
  return {
    ...page,
    data: page.data.map((asset) => toConnectedAsset(ctx, asset)),
  };
}

export async function uploadMedia(
  ctx: OrvenContext,
  input: { file: File; alt: string },
): Promise<ServiceResult<{ asset: ConnectedMediaAsset }>> {
  // Checked here too, so oversized or unexpected files never leave this server.
  if (!(MEDIA_UPLOAD_LIMITS.contentTypes as readonly string[]).includes(input.file.type)) {
    return fail(
      'validation',
      `${input.file.name}: OrvenCMS accepts JPEG, PNG, WebP, GIF, AVIF and PDF files.`,
    );
  }
  if (input.file.size > MEDIA_UPLOAD_LIMITS.maxBytes) {
    return fail('validation', `${input.file.name} is larger than 10 MB.`);
  }
  try {
    const asset = await ctx.client.media.upload(ctx.organization.id, {
      file: input.file,
      fileName: input.file.name,
      ...(input.alt.trim() !== '' && { alt: input.alt.trim() }),
    });
    return { ok: true, asset: toConnectedAsset(ctx, asset) };
  } catch (error) {
    return toServiceFailure(error);
  }
}

export async function updateMediaAlt(
  ctx: OrvenContext,
  input: { id: string; alt: string },
): Promise<ServiceResult<{ asset: ConnectedMediaAsset }>> {
  try {
    const asset = await ctx.client.media.update(ctx.organization.id, input.id, {
      alt: input.alt.trim() === '' ? null : input.alt.trim(),
    });
    return { ok: true, asset: toConnectedAsset(ctx, asset) };
  } catch (error) {
    return toServiceFailure(error);
  }
}

export async function deleteMedia(
  ctx: OrvenContext,
  input: { id: string },
): Promise<ServiceResult<object>> {
  try {
    await ctx.client.media.delete(ctx.organization.id, input.id);
    return { ok: true };
  } catch (error) {
    return toServiceFailure(error);
  }
}
