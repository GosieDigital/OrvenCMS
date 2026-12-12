/**
 * Regression tests for field-level `access` (D6 follow-up): where the
 * permission named in `access.update` is enforced, where it is not, and that
 * create, update, version restore and publish treat it consistently.
 *
 * Intended behaviour pinned here:
 * - `access` is a write-time guard on the draft. Create, update and version
 *   restore require the permission when the value of a guarded field changes.
 * - It applies to the top-level fields of a content type and to the top-level
 *   fields of every block in a dynamic zone (new, changed, removed or retyped
 *   blocks). A guarded top-level group, component or array is guarded as a whole.
 * - Publishing ships the stored draft: it needs `content:publish`, not the
 *   field permissions, because every change in the draft already passed them.
 * - `access` inside a group, component, array or block group is accepted at
 *   registration but NOT enforced. This is the open owner decision D6
 *   (`docs/audits/PHASE3_CONTINUATION.md` section 3); the tests below fail if
 *   that changes without the documentation being updated.
 */
import {
  ForbiddenError,
  NotFoundError,
  generateId,
  organizationScope,
  type ResourceScope,
} from '@orven/core';
import { createTenantContext, type Role } from '@orven/permissions';
import { describe, expect, it } from 'vitest';
import { createSchemaRegistry } from '../engine/registry.js';
import { createInMemoryContentEntryRepository } from '../testing/index.js';
import { createContentService } from './service.js';

const ORG = generateId();
/** Neither `editor` nor `manager` holds it; `owner` does. */
const GUARD = { update: 'organization:update' } as const;

function setup() {
  const registry = createSchemaRegistry()
    .registerBlock({
      type: 'promo',
      label: 'Promotion',
      fields: [
        { name: 'headline', type: 'text' },
        { name: 'discount', type: 'number', access: GUARD },
        {
          name: 'terms',
          type: 'group',
          fields: [{ name: 'fine', type: 'text', access: GUARD }],
        },
      ],
    })
    .registerBlock({
      type: 'note',
      label: 'Note',
      fields: [{ name: 'text', type: 'text' }],
    })
    .registerContentType({
      name: 'offer',
      label: 'Offer',
      fields: [
        { name: 'heading', type: 'text' },
        { name: 'price', type: 'number', access: GUARD },
        { name: 'region', type: 'text', localized: false, access: GUARD },
        {
          name: 'details',
          type: 'group',
          fields: [
            { name: 'cost', type: 'number', access: GUARD },
            { name: 'note', type: 'text' },
          ],
        },
        {
          name: 'audit',
          type: 'group',
          access: GUARD,
          fields: [{ name: 'checkedBy', type: 'text' }],
        },
        {
          name: 'items',
          type: 'array',
          fields: [{ name: 'code', type: 'text', access: GUARD }],
        },
        { name: 'layout', type: 'dynamicZone', blocks: ['promo', 'note'] },
      ],
    })
    .seal();
  const service = createContentService({
    registry,
    entries: createInMemoryContentEntryRepository(),
    resolvers: [],
    resolveScope: (organizationId, { brandId, locationId }) => {
      if (brandId || locationId) throw new NotFoundError('Brand', brandId ?? '');
      return Promise.resolve(organizationScope(organizationId));
    },
  });
  return { service };
}

function tenant(role: Role, scope: ResourceScope = organizationScope(ORG)) {
  const userId = generateId();
  return createTenantContext(
    { userId, assignments: [{ id: generateId(), userId, role, scope }] },
    ORG,
    { auth: { method: 'session' } },
  );
}

const promo = (data: Record<string, unknown>, id = generateId()) => ({
  id,
  type: 'promo',
  version: 1,
  data,
});

const offer = (data: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
  contentType: 'offer',
  locale: 'en',
  title: 'Offer',
  slug: `offer-${generateId().slice(-8)}`,
  data,
  ...overrides,
});

describe('field access: top-level fields of a content type', () => {
  it('requires the permission to set a guarded field on create', async () => {
    const { service } = setup();
    await expect(service.entries.create(tenant('editor'), offer({ price: 10 }))).rejects.toThrow(
      ForbiddenError,
    );
    await expect(service.entries.create(tenant('manager'), offer({ price: 10 }))).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      service.entries.create(tenant('owner'), offer({ price: 10 })),
    ).resolves.toMatchObject({ data: { price: 10 } });
    // Leaving the guarded field out needs no permission.
    await expect(
      service.entries.create(tenant('editor'), offer({ heading: 'Lunch' })),
    ).resolves.toMatchObject({ data: { heading: 'Lunch' } });
  });

  it('requires the permission to change or clear a guarded value on update, not to keep it', async () => {
    const { service } = setup();
    const editor = tenant('editor');
    const entry = await service.entries.create(tenant('owner'), offer({ price: 10 }));
    await expect(
      service.entries.update(editor, entry.id, { revision: entry.revision, data: { price: 12 } }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      service.entries.update(editor, entry.id, { revision: entry.revision, data: {} }),
    ).rejects.toThrow(ForbiddenError);
    // Other fields stay editable as long as the guarded value is sent unchanged.
    await expect(
      service.entries.update(editor, entry.id, {
        revision: entry.revision,
        data: { price: 10, heading: 'Dinner' },
      }),
    ).resolves.toMatchObject({ data: { price: 10, heading: 'Dinner' } });
  });

  it('guards a top-level group as a whole', async () => {
    const { service } = setup();
    const editor = tenant('editor');
    await expect(
      service.entries.create(editor, offer({ audit: { checkedBy: 'me' } })),
    ).rejects.toThrow(ForbiddenError);
    const entry = await service.entries.create(
      tenant('owner'),
      offer({ audit: { checkedBy: 'owner' } }),
    );
    await expect(
      service.entries.update(editor, entry.id, {
        revision: entry.revision,
        data: { audit: { checkedBy: 'someone else' } },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it('checks a non-localized guarded field on the variant that changes it; the copy to other locales follows', async () => {
    const { service } = setup();
    const owner = tenant('owner');
    const editor = tenant('editor');
    const en = await service.entries.create(owner, offer({ region: 'north' }));
    const de = await service.entries.create(
      owner,
      offer({}, { locale: 'de', documentId: en.documentId, slug: en.slug }),
    );
    expect(de.data.region).toBe('north');

    await expect(
      service.entries.update(editor, de.id, { revision: de.revision, data: { region: 'south' } }),
    ).rejects.toThrow(ForbiddenError);
    // An editor can still edit the variant while the shared value stays as it is.
    await expect(
      service.entries.update(editor, de.id, {
        revision: de.revision,
        data: { region: 'north', heading: 'Mittag' },
      }),
    ).resolves.toMatchObject({ data: { region: 'north', heading: 'Mittag' } });

    const current = await service.entries.get(owner, en.id);
    await service.entries.update(owner, en.id, {
      revision: current.revision,
      data: { region: 'south' },
    });
    expect((await service.entries.get(owner, de.id)).data.region).toBe('south');
  });

  it('treats a translation that takes over a guarded shared value as setting it (current, conservative behaviour)', async () => {
    const { service } = setup();
    const en = await service.entries.create(tenant('owner'), offer({ region: 'north' }));
    // The editor does not choose the value; the new variant copies it from its document. The
    // check still compares against "no previous value", so the editor needs the permission.
    // Recorded as a D6 follow-up in PHASE3_CONTINUATION.md section 14.
    await expect(
      service.entries.create(
        tenant('editor'),
        offer({}, { locale: 'de', documentId: en.documentId, slug: en.slug }),
      ),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe('field access: top-level fields of a block', () => {
  const editor = () => tenant('editor');

  it('requires the permission for a new block that sets a guarded field', async () => {
    const { service } = setup();
    await expect(
      service.entries.create(editor(), offer({ layout: [promo({ discount: 20 })] })),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      service.entries.create(editor(), offer({ layout: [promo({ headline: 'Two for one' })] })),
    ).resolves.toBeDefined();

    const entry = await service.entries.create(editor(), offer({ layout: [] }));
    await expect(
      service.entries.update(editor(), entry.id, {
        revision: entry.revision,
        data: { layout: [promo({ discount: 20 })] },
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it('requires the permission to change, remove or retype a block whose guarded field is set', async () => {
    const { service } = setup();
    const guarded = promo({ headline: 'Happy hour', discount: 20 });
    const entry = await service.entries.create(tenant('owner'), offer({ layout: [guarded] }));
    const update = (layout: unknown[]) =>
      service.entries.update(editor(), entry.id, { revision: entry.revision, data: { layout } });

    await expect(update([{ ...guarded, data: { ...guarded.data, discount: 25 } }])).rejects.toThrow(
      ForbiddenError,
    );
    await expect(update([])).rejects.toThrow(ForbiddenError);
    // Retyped: same id, another block type without guarded fields. The old block counts as
    // removed, so its guarded value is dropped, which needs the permission.
    await expect(
      update([{ id: guarded.id, type: 'note', version: 1, data: { text: 'Happy hour' } }]),
    ).rejects.toThrow(ForbiddenError);
    // Same id and type, with the guarded field left out: the old value is dropped too.
    await expect(update([promo({ headline: 'Happy hour' }, guarded.id)])).rejects.toThrow(
      ForbiddenError,
    );
    // Editing the unguarded field of the same block is allowed.
    await expect(
      update([{ ...guarded, data: { ...guarded.data, headline: 'Late happy hour' } }]),
    ).resolves.toMatchObject({ revision: entry.revision + 1 });
  });

  it('lets an editor remove or reorder blocks whose guarded fields are not set', async () => {
    const { service } = setup();
    const first = promo({ headline: 'A' });
    const second = promo({ headline: 'B' });
    const guarded = promo({ headline: 'C', discount: 5 });
    const entry = await service.entries.create(
      tenant('owner'),
      offer({ layout: [first, second, guarded] }),
    );
    await expect(
      service.entries.update(editor(), entry.id, {
        revision: entry.revision,
        data: { layout: [guarded, first] },
      }),
    ).resolves.toMatchObject({ revision: entry.revision + 1 });
  });
});

describe('field access: nested fields are not enforced (open decision D6)', () => {
  it('ignores access inside a group, an array and a block group', async () => {
    const { service } = setup();
    const editor = tenant('editor');
    const block = promo({ headline: 'H', terms: { fine: 'set by the owner' } });
    const entry = await service.entries.create(
      tenant('owner'),
      offer({
        details: { cost: 3 },
        items: [{ code: 'A1' }],
        layout: [block],
      }),
    );
    const changed = await service.entries.update(editor, entry.id, {
      revision: entry.revision,
      data: {
        details: { cost: 1 },
        items: [{ code: 'B2' }],
        layout: [{ ...block, data: { ...block.data, terms: { fine: 'changed by an editor' } } }],
      },
    });
    expect(changed.data).toMatchObject({
      details: { cost: 1 },
      items: [{ code: 'B2' }],
    });
    // The editor could also create these values without the permission.
    await expect(
      service.entries.create(editor, offer({ details: { cost: 9 }, items: [{ code: 'Z' }] })),
    ).resolves.toBeDefined();
  });
});

describe('field access: version restore and publish', () => {
  it('checks a version restore like an update: a restore that changes a guarded value needs the permission', async () => {
    const { service } = setup();
    const owner = tenant('owner');
    const editor = tenant('editor');
    let entry = await service.entries.create(owner, offer({ price: 10, heading: 'v1' }));
    entry = await service.entries.publish(owner, entry.id, { revision: entry.revision });
    const v1 = entry.publishedRevision ?? 0;
    entry = await service.entries.update(owner, entry.id, {
      revision: entry.revision,
      data: { price: 15, heading: 'v2' },
    });
    entry = await service.entries.publish(owner, entry.id, { revision: entry.revision });

    await expect(service.entries.restoreVersion(editor, entry.id, v1)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(service.entries.restoreVersion(owner, entry.id, v1)).resolves.toMatchObject({
      data: { price: 10, heading: 'v1' },
    });
  });

  it('lets an editor restore a version whose guarded values match the draft', async () => {
    const { service } = setup();
    const owner = tenant('owner');
    let entry = await service.entries.create(owner, offer({ price: 10, heading: 'v1' }));
    entry = await service.entries.publish(owner, entry.id, { revision: entry.revision });
    const v1 = entry.publishedRevision ?? 0;
    entry = await service.entries.update(owner, entry.id, {
      revision: entry.revision,
      data: { price: 10, heading: 'v2' },
    });
    await expect(
      service.entries.restoreVersion(tenant('editor'), entry.id, v1),
    ).resolves.toMatchObject({ data: { price: 10, heading: 'v1' } });
  });

  it('publishes a draft with guarded changes with content:publish alone', async () => {
    const { service } = setup();
    const owner = tenant('owner');
    const manager = tenant('manager');
    const entry = await service.entries.create(
      owner,
      offer({ price: 10, layout: [promo({ discount: 20 })] }),
    );
    // The manager holds content:publish but not the field permission. The guarded values were
    // written by someone who held it, so publishing them is a publishing decision only.
    await expect(
      service.entries.publish(manager, entry.id, { revision: entry.revision }),
    ).resolves.toMatchObject({ status: 'published', publishedData: { price: 10 } });
    // Without content:publish, publishing is refused whatever the fields. The permission check
    // comes first, so the (current) revision passed here plays no part.
    await expect(
      service.entries.publish(tenant('editor'), entry.id, { revision: entry.revision + 1 }),
    ).rejects.toThrow(ForbiddenError);
  });
});
