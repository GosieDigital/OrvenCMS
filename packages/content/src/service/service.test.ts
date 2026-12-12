import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  brandScope,
  generateId,
  locationScope,
  organizationScope,
  type ResourceScope,
} from '@orven/core';
import { createTenantContext, type Role } from '@orven/permissions';
import { describe, expect, it } from 'vitest';
import type { BlockInstance } from '../engine/registry.js';
import { createSchemaRegistry } from '../engine/registry.js';
import { coreContentModule } from '../library/core-module.js';
import {
  createInMemoryContentEntryRepository,
  createInMemoryMediaRepository,
  createInMemoryMediaStore,
} from '../testing/index.js';
import type { ReferenceResolver } from './ports.js';
import { createContentReferenceResolvers, createContentService } from './service.js';

const ORG_A = generateId();
const ORG_B = generateId();
const BRAND_A1 = generateId();
const BRAND_A2 = generateId();
const LOCATION_A1 = generateId();
const LOCATION_A1B = generateId();
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const brands = new Map([
  [BRAND_A1, ORG_A],
  [BRAND_A2, ORG_A],
]);
const locations = new Map([
  [LOCATION_A1, { organizationId: ORG_A, brandId: BRAND_A1 }],
  [LOCATION_A1B, { organizationId: ORG_A, brandId: BRAND_A1 }],
]);

/** Fake "dish" resolver: two published dishes, one draft dish, one of another org. */
const DISH_PUBLISHED = generateId();
const DISH_DRAFT = generateId();
const DISH_OTHER_ORG = generateId();
const dishResolver: ReferenceResolver = {
  target: 'dish',
  resolve({ organizationId, ids, mode }) {
    const dishes = [
      { id: DISH_PUBLISHED, organizationId: ORG_A, status: 'published', name: 'Pasta' },
      { id: DISH_DRAFT, organizationId: ORG_A, status: 'draft', name: 'Secret special' },
      { id: DISH_OTHER_ORG, organizationId: ORG_B, status: 'published', name: 'Foreign' },
    ];
    return Promise.resolve(
      new Map(
        dishes
          .filter((dish) => dish.organizationId === organizationId && ids.includes(dish.id))
          .filter((dish) => mode === 'draft' || dish.status === 'published')
          .map((dish) => [dish.id, { id: dish.id, name: dish.name }]),
      ),
    );
  },
};

/** Media of organization A at organization level and at brand A2, uploaded by its owner. */
async function seededMedia() {
  const context = setup();
  const owner = tenant('owner', organizationScope(ORG_A));
  const upload = (scope: { brandId?: string } = {}) =>
    context.service.media.upload(owner, {
      fileName: 'a.png',
      contentType: 'image/png',
      data: PNG,
      ...scope,
    });
  return {
    ...context,
    assets: { org: await upload(), brandA2: await upload({ brandId: BRAND_A2 }) },
  };
}

function setup(
  options: {
    /** Share the stored entries with another setup (for schema-change tests). */
    entries?: ReturnType<typeof createInMemoryContentEntryRepository>;
    /** Content types allowed in `readingList.posts`. */
    postTypes?: string[];
  } = {},
) {
  const builder = createSchemaRegistry()
    .registerReferenceTarget({ name: 'dish', label: 'Dish' })
    .use(coreContentModule)
    .registerBlock({
      type: 'dish-list',
      label: 'Dishes',
      fields: [
        { name: 'dishes', type: 'relationship', target: 'dish', multiple: true, required: true },
      ],
    })
    .registerBlock({
      type: 'announcement',
      label: 'Announcement',
      permission: 'content:publish',
      fields: [{ name: 'text', type: 'text' }],
    })
    .registerBlock({
      type: 'badge',
      label: 'Badge',
      fields: [
        { name: 'label', type: 'text' },
        { name: 'code', type: 'text', readOnly: true, defaultValue: 'B1' },
      ],
    })
    .registerComponent({
      name: 'stamp',
      label: 'Stamp',
      fields: [
        { name: 'by', type: 'text' },
        { name: 'checksum', type: 'text', readOnly: true, defaultValue: 'c0' },
      ],
    })
    .registerContentType({
      name: 'menuCard',
      label: 'Menu card',
      fields: [
        { name: 'heading', type: 'text' },
        {
          name: 'dishes',
          type: 'relationship',
          target: 'dish',
          multiple: true,
          localized: false,
        },
      ],
    })
    .registerContentType({
      name: 'product',
      label: 'Product',
      fields: [
        { name: 'name', type: 'text' },
        { name: 'sku', type: 'text', readOnly: true, defaultValue: 'pending' },
        { name: 'note', type: 'text', hidden: true },
        { name: 'price', type: 'number', localized: false },
        { name: 'layout', type: 'dynamicZone', blocks: ['badge'] },
        {
          name: 'details',
          type: 'group',
          fields: [
            { name: 'origin', type: 'text', readOnly: true, defaultValue: 'IT' },
            { name: 'supplier', type: 'text', hidden: true },
            { name: 'notes', type: 'text' },
          ],
        },
        { name: 'stamp', type: 'component', component: 'stamp' },
        {
          name: 'variants',
          type: 'array',
          fields: [{ name: 'code', type: 'text', readOnly: true }],
        },
      ],
    })
    .registerContentType({
      name: 'readingList',
      label: 'Reading list',
      fields: [
        { name: 'anything', type: 'relationship', target: 'entry', multiple: true },
        {
          name: 'posts',
          type: 'relationship',
          target: 'entry',
          contentTypes: options.postTypes ?? ['blogPost'],
          multiple: true,
        },
      ],
    });
  const registry = builder.seal();
  const entries = options.entries ?? createInMemoryContentEntryRepository();
  const media = { repository: createInMemoryMediaRepository(), store: createInMemoryMediaStore() };
  const service = createContentService({
    registry,
    entries,
    media,
    resolvers: [dishResolver, ...createContentReferenceResolvers({ entries, media })],
    resolveScope: (organizationId, { brandId, locationId }) =>
      Promise.resolve().then(() => {
        if (locationId) {
          const location = locations.get(locationId);
          if (location?.organizationId !== organizationId)
            throw new NotFoundError('Location', locationId);
          return locationScope(organizationId, location.brandId, locationId);
        }
        if (brandId) {
          if (brands.get(brandId) !== organizationId) throw new NotFoundError('Brand', brandId);
          return brandScope(organizationId, brandId);
        }
        return organizationScope(organizationId);
      }),
  });
  return { service, entries, media };
}

function tenant(role: Role, scope: ResourceScope, organizationId = scope.organizationId) {
  const userId = generateId();
  return createTenantContext(
    { userId, assignments: [{ id: generateId(), userId, role, scope }] },
    organizationId,
    {
      auth: { method: 'session' },
    },
  );
}

const paragraph = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', children: [{ text }] }],
});
const blockOf = (type: string, data: Record<string, unknown>) => ({
  id: generateId(),
  type,
  version: 1,
  data,
});

const pageInput = (overrides: Record<string, unknown> = {}) => ({
  contentType: 'page',
  locale: 'en',
  title: 'Home',
  slug: 'home',
  template: 'standard',
  data: {
    layout: [
      blockOf('hero', { heading: 'Welcome' }),
      blockOf('rich-text', { body: paragraph('Fresh pasta every day') }),
      blockOf('dish-list', { dishes: [{ id: DISH_PUBLISHED }, { id: DISH_DRAFT }] }),
    ],
  },
  ...overrides,
});

describe('content service: drafts, publishing, delivery', () => {
  it('creates a draft, publishes it and delivers only the published snapshot', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const draft = await service.entries.create(owner, pageInput());
    expect(draft).toMatchObject({ status: 'draft', revision: 1, organizationId: ORG_A });

    // Unpublished content is not delivered.
    await expect(
      service.delivery.get(ORG_A, { contentType: 'page', locale: 'en', slug: 'home' }),
    ).rejects.toThrow(NotFoundError);

    const published = await service.entries.publish(owner, draft.id);
    expect(published.status).toBe('published');

    // Edit the draft after publishing: delivery keeps the published version.
    await service.entries.update(owner, draft.id, {
      revision: published.revision,
      title: 'Home (draft)',
      data: { layout: [blockOf('hero', { heading: 'Unreleased heading' })] },
    });
    const delivered = await service.delivery.get(ORG_A, {
      contentType: 'page',
      locale: 'en',
      slug: 'home',
    });
    expect(delivered.entry.title).toBe('Home');
    expect(JSON.stringify(delivered)).not.toContain('Unreleased heading');
    // Published delivery resolves only published dishes (no draft leak).
    expect(Object.keys(delivered.included.dish ?? {})).toEqual([DISH_PUBLISHED]);

    // Preview shows the draft with draft references, for authorized users only.
    const preview = await service.entries.preview(owner, draft.id);
    expect(preview.entry.title).toBe('Home (draft)');

    // Other organizations cannot read the slug.
    await expect(
      service.delivery.get(ORG_B, { contentType: 'page', locale: 'en', slug: 'home' }),
    ).rejects.toThrow(NotFoundError);

    // Publishing advanced the revision (DB-01): the version carries the published revision.
    const versions = await service.entries.versions(owner, draft.id);
    expect(versions.map((version) => version.revision)).toEqual([published.revision]);
    expect(published.revision).toBe(draft.revision + 1);
  });

  describe('publish concurrency (DB-01)', () => {
    it('advances the revision and reports no unpublished changes', async () => {
      const { service } = setup();
      const owner = tenant('owner', organizationScope(ORG_A));
      const draft = await service.entries.create(owner, pageInput());
      const published = await service.entries.publish(owner, draft.id, {
        revision: draft.revision,
      });
      expect(published.revision).toBe(draft.revision + 1);
      expect(published.publishedRevision).toBe(published.revision);
      // Republishing an unchanged, published revision stays a no-op.
      const again = await service.entries.publish(owner, draft.id, {
        revision: published.revision,
      });
      expect(again.revision).toBe(published.revision);
      expect(await service.entries.versions(owner, draft.id)).toHaveLength(1);
    });

    it('rejects a save based on the revision before a publish instead of reverting it', async () => {
      const { service } = setup();
      const owner = tenant('owner', organizationScope(ORG_A));
      const draft = await service.entries.create(owner, pageInput());
      await service.entries.publish(owner, draft.id, { revision: draft.revision });
      await expect(
        service.entries.update(owner, draft.id, { revision: draft.revision, title: 'Stale' }),
      ).rejects.toThrow(ConflictError);
      const delivered = await service.delivery.get(ORG_A, {
        contentType: 'page',
        locale: 'en',
        slug: 'home',
      });
      expect(delivered.entry.title).toBe('Home');
    });

    it('rejects a second publish based on the same revision with a conflict', async () => {
      const { service } = setup();
      const owner = tenant('owner', organizationScope(ORG_A));
      const draft = await service.entries.create(owner, pageInput());
      await service.entries.publish(owner, draft.id, { revision: draft.revision });
      await expect(
        service.entries.publish(owner, draft.id, { revision: draft.revision }),
      ).rejects.toThrow(ConflictError);
      expect(await service.entries.versions(owner, draft.id)).toHaveLength(1);
    });

    it('keeps unpublish and later edits working from the published revision', async () => {
      const { service } = setup();
      const owner = tenant('owner', organizationScope(ORG_A));
      const draft = await service.entries.create(owner, pageInput());
      const published = await service.entries.publish(owner, draft.id);
      const edited = await service.entries.update(owner, draft.id, {
        revision: published.revision,
        title: 'Edited',
      });
      expect(edited.revision).toBe(published.revision + 1);
      expect(edited.publishedRevision).toBe(published.revision);
      const republished = await service.entries.publish(owner, draft.id, {
        revision: edited.revision,
      });
      expect(republished.publishedRevision).toBe(republished.revision);
      const unpublished = await service.entries.unpublish(owner, draft.id);
      expect(unpublished.revision).toBe(republished.revision + 1);
      // Versions are listed newest first.
      expect((await service.entries.versions(owner, draft.id)).map((v) => v.revision)).toEqual([
        republished.revision,
        published.revision,
      ]);
    });
  });

  it('keeps delivering the published slug until the slug change is published', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const draft = await service.entries.create(owner, pageInput({ slug: 'menu' }));
    const live = await service.entries.publish(owner, draft.id);
    const renamed = await service.entries.update(owner, draft.id, {
      revision: live.revision,
      slug: 'speisekarte',
    });
    expect(renamed).toMatchObject({ slug: 'speisekarte', publishedSlug: 'menu' });

    const get = (slug: string) =>
      service.delivery.get(ORG_A, { contentType: 'page', locale: 'en', slug });
    // The old URL keeps working, the new one is not public yet.
    expect((await get('menu')).entry.slug).toBe('menu');
    await expect(get('speisekarte')).rejects.toThrow(NotFoundError);
    const listed = await service.delivery.list(ORG_A, { contentType: 'page', locale: 'en' });
    expect(listed.items.map((item) => item.slug)).toEqual(['menu']);
    // Preview shows the draft slug.
    expect((await service.entries.preview(owner, draft.id)).entry.slug).toBe('speisekarte');

    // Publishing switches delivery to the new slug.
    await service.entries.publish(owner, draft.id);
    expect((await get('speisekarte')).entry.slug).toBe('speisekarte');
    await expect(get('menu')).rejects.toThrow(NotFoundError);

    // Unpublishing removes it from delivery.
    await service.entries.unpublish(owner, draft.id);
    await expect(get('speisekarte')).rejects.toThrow(NotFoundError);
  });

  it('does not let a draft publish a slug that another entry still serves', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const first = await service.entries.create(owner, pageInput({ slug: 'menu' }));
    const live = await service.entries.publish(owner, first.id);
    await service.entries.update(owner, first.id, { revision: live.revision, slug: 'old-menu' });
    const second = await service.entries.create(
      owner,
      pageInput({ slug: 'menu', title: 'New menu' }),
    );
    await expect(service.entries.publish(owner, second.id)).rejects.toMatchObject({
      code: 'conflict',
      reason: 'published_slug_taken',
    });
    // Publishing the rename frees the slug.
    await service.entries.publish(owner, first.id);
    await expect(service.entries.publish(owner, second.id)).resolves.toMatchObject({
      publishedSlug: 'menu',
    });
  });

  it('rejects publishing incomplete content but allows saving it as draft', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const draft = await service.entries.create(
      owner,
      pageInput({ template: 'landing', data: { layout: [blockOf('hero', {})] } }),
    );
    await expect(service.entries.publish(owner, draft.id)).rejects.toThrow(ValidationError);
  });

  it('uses optimistic concurrency for updates', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const draft = await service.entries.create(owner, pageInput());
    await service.entries.update(owner, draft.id, { revision: 1, title: 'First' });
    await expect(
      service.entries.update(owner, draft.id, { revision: 1, title: 'Stale' }),
    ).rejects.toMatchObject({
      code: 'conflict',
      reason: 'stale_revision',
      details: { currentRevision: 2 },
    });
  });

  it('keeps stable block ids across saves and reordering', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const draft = await service.entries.create(owner, pageInput());
    const layout = draft.data.layout as unknown as BlockInstance[];
    const reordered = [...layout].reverse();
    const updated = await service.entries.update(owner, draft.id, {
      revision: draft.revision,
      data: { layout: reordered },
    });
    expect((updated.data.layout as unknown as BlockInstance[]).map((block) => block.id)).toEqual(
      reordered.map((block) => block.id),
    );
  });

  it('rejects references to records of other organizations or that do not exist', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    for (const id of [DISH_OTHER_ORG, generateId()]) {
      await expect(
        service.entries.create(
          owner,
          pageInput({
            slug: `p-${id.slice(-6)}`,
            data: { layout: [blockOf('dish-list', { dishes: [{ id }] })] },
          }),
        ),
      ).rejects.toThrow(/Invalid references/);
    }
  });

  it('enforces unique slugs per type, locale and scope and supports translations', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const english = await service.entries.create(owner, pageInput());
    await expect(service.entries.create(owner, pageInput())).rejects.toMatchObject({
      code: 'conflict',
      reason: 'slug_taken',
    });
    const german = await service.entries.create(
      owner,
      pageInput({ locale: 'de', documentId: english.documentId, title: 'Startseite' }),
    );
    expect(german.documentId).toBe(english.documentId);
    // Same slug in another brand is fine.
    await service.entries.create(owner, pageInput({ brandId: BRAND_A1 }));
  });
});

describe('content service: tenancy and permissions', () => {
  it('hides entries of other organizations and rejects forged scope ids', async () => {
    const { service } = setup();
    const ownerA = tenant('owner', organizationScope(ORG_A));
    const ownerB = tenant('owner', organizationScope(ORG_B));
    const entry = await service.entries.create(ownerA, pageInput());
    await expect(service.entries.get(ownerB, entry.id)).rejects.toThrow(NotFoundError);
    await expect(
      service.entries.update(ownerB, entry.id, { revision: 1, title: 'x' }),
    ).rejects.toThrow(NotFoundError);
    await expect(service.entries.publish(ownerB, entry.id)).rejects.toThrow(NotFoundError);
    // Org B cannot attach content to org A's brand.
    await expect(service.entries.create(ownerB, pageInput({ brandId: BRAND_A1 }))).rejects.toThrow(
      NotFoundError,
    );
    // Location must belong to the given brand.
    await expect(
      service.entries.create(ownerA, pageInput({ brandId: BRAND_A2, locationId: LOCATION_A1 })),
    ).rejects.toThrow(NotFoundError);
    const list = await service.entries.list(ownerB, { contentType: 'page' });
    expect(list.items).toEqual([]);
  });

  it('rejects forged or missing tenant contexts', async () => {
    const { service } = setup();
    const real = tenant('owner', organizationScope(ORG_A));
    const forged = { ...real };
    await expect(service.entries.create(forged as never, pageInput())).rejects.toThrow(
      ForbiddenError,
    );
    await expect(service.entries.list(undefined as never, { contentType: 'page' })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('limits brand editors to their brand and forbids publishing', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const editor = tenant('editor', brandScope(ORG_A, BRAND_A1));
    const own = await service.entries.create(editor, pageInput({ brandId: BRAND_A1 }));
    await expect(service.entries.create(editor, pageInput({ brandId: BRAND_A2 }))).rejects.toThrow(
      ForbiddenError,
    );
    await expect(service.entries.create(editor, pageInput({ slug: 'org-level' }))).rejects.toThrow(
      ForbiddenError,
    );
    await expect(service.entries.publish(editor, own.id)).rejects.toThrow(ForbiddenError);

    const otherBrand = await service.entries.create(owner, pageInput({ brandId: BRAND_A2 }));
    await expect(service.entries.get(editor, otherBrand.id)).rejects.toThrow(NotFoundError);
    const visible = await service.entries.list(editor, { contentType: 'page' });
    expect(visible.items.map((entry) => entry.id)).toEqual([own.id]);
  });

  it('lets location managers publish at their location only', async () => {
    const { service } = setup();
    const manager = tenant('manager', locationScope(ORG_A, BRAND_A1, LOCATION_A1));
    const entry = await service.entries.create(
      manager,
      pageInput({ brandId: BRAND_A1, locationId: LOCATION_A1 }),
    );
    await expect(service.entries.publish(manager, entry.id)).resolves.toMatchObject({
      status: 'published',
    });
    await expect(service.entries.create(manager, pageInput({ brandId: BRAND_A1 }))).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('applies block-level permissions', async () => {
    const { service } = setup();
    const editor = tenant('editor', organizationScope(ORG_A));
    await expect(
      service.entries.create(
        editor,
        pageInput({ data: { layout: [blockOf('announcement', { text: 'Closed today' })] } }),
      ),
    ).rejects.toThrow(ForbiddenError);
  });

  it('treats a changed block type under the same id as removing the old block', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const editor = tenant('editor', organizationScope(ORG_A));
    const notice = blockOf('announcement', { text: 'Closed today' });
    const entry = await service.entries.create(owner, pageInput({ data: { layout: [notice] } }));
    // Keeping the id but swapping the type would drop the restricted block.
    await expect(
      service.entries.update(editor, entry.id, {
        revision: entry.revision,
        data: { layout: [{ ...blockOf('hero', { heading: 'Hi' }), id: notice.id }] },
      }),
    ).rejects.toThrow(ForbiddenError);
    // Removing it outright is just as restricted; the owner may do both.
    await expect(
      service.entries.update(editor, entry.id, { revision: entry.revision, data: { layout: [] } }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      service.entries.update(owner, entry.id, {
        revision: entry.revision,
        data: { layout: [{ ...blockOf('hero', { heading: 'Hi' }), id: notice.id }] },
      }),
    ).resolves.toMatchObject({ revision: entry.revision + 1 });
  });

  it('requires content:publish to delete a published entry', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const editor = tenant('editor', organizationScope(ORG_A));
    const draft = await service.entries.create(owner, pageInput({ slug: 'draft-only' }));
    const published = await service.entries.create(owner, pageInput({ slug: 'live' }));
    await service.entries.publish(owner, published.id, { revision: published.revision });
    await expect(service.entries.delete(editor, published.id)).rejects.toThrow(ForbiddenError);
    await expect(service.entries.delete(editor, draft.id)).resolves.toBeUndefined();
    await expect(service.entries.delete(owner, published.id)).resolves.toBeUndefined();
  });

  it('refuses to delete an entry that other entries reference, until the reference is gone (D7)', async () => {
    const { service, entries } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const post = (slug: string, related: string[] = []) => ({
      contentType: 'blogPost',
      locale: 'en',
      title: slug,
      slug,
      data: { related: related.map((id) => ({ id })) },
    });
    const target = await service.entries.create(owner, post('target'));
    const linking = await service.entries.create(owner, post('linking', [target.id]));
    await expect(service.entries.delete(owner, target.id)).rejects.toThrow(ConflictError);
    expect(await entries.findById(ORG_A, target.id)).not.toBeNull();
    // Once nothing references it, the entry can be deleted.
    await service.entries.update(owner, linking.id, {
      data: { related: [] },
      revision: linking.revision,
    });
    await expect(service.entries.delete(owner, target.id)).resolves.toBeUndefined();
    // A save that references an entry deleted meanwhile is refused.
    const current = await service.entries.get(owner, linking.id);
    await expect(
      entries.update({ ...current, revision: current.revision + 1 }, current.revision, [
        { target: 'entry', id: target.id },
      ]),
    ).rejects.toThrow(ConflictError);
  });

  it('passes the references of the written data to every repository write (D7 locks)', async () => {
    // The PostgreSQL repository locks exactly the references it is given; a use case that dropped
    // them would reopen the delete race without failing any other test (review finding L1).
    const { service, entries } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const dishes = [{ target: 'dish', id: DISH_PUBLISHED }];
    const lastWrite = (id: string) => {
      const write = entries.writes.filter((candidate) => candidate.entryId === id).at(-1);
      return {
        operation: write?.operation,
        references: write?.references?.map(({ target, id: referenced }) => ({
          target,
          id: referenced,
        })),
      };
    };
    const card = (locale: string, slug: string, documentId?: string) => ({
      contentType: 'menuCard',
      locale,
      title: slug,
      slug,
      ...(documentId === undefined ? {} : { documentId }),
      data: { heading: slug, dishes: [{ id: DISH_PUBLISHED }] },
    });

    const english = await service.entries.create(owner, card('en', 'card'));
    expect(lastWrite(english.id)).toEqual({ operation: 'create', references: dishes });

    const saved = await service.entries.update(owner, english.id, {
      revision: english.revision,
      data: { heading: 'Card', dishes: [{ id: DISH_PUBLISHED }] },
    });
    expect(lastWrite(english.id)).toEqual({ operation: 'update', references: dishes });

    const published = await service.entries.publish(owner, english.id, {
      revision: saved.revision,
    });
    expect(lastWrite(english.id)).toEqual({ operation: 'publish', references: dishes });

    const emptied = await service.entries.update(owner, english.id, {
      revision: published.revision,
      data: { heading: 'Card', dishes: [] },
    });
    expect(lastWrite(english.id)).toEqual({ operation: 'update', references: [] });
    const [version] = await entries.listVersions(ORG_A, english.id);
    if (!version) throw new Error('expected a published version');
    await service.entries.restoreVersion(owner, english.id, version.revision);
    expect(lastWrite(english.id)).toEqual({ operation: 'update', references: dishes });

    // Shared (non-localized) fields are copied to the other locale variants: that write must lock
    // the sibling's references too.
    const german = await service.entries.create(owner, card('de', 'karte', english.documentId));
    const current = await service.entries.get(owner, english.id);
    await service.entries.update(owner, english.id, {
      revision: current.revision,
      data: { heading: 'Card', dishes: [] },
    });
    expect(lastWrite(german.id)).toEqual({ operation: 'update', references: [] });
    await service.entries.update(owner, english.id, {
      revision: current.revision + 1,
      data: { heading: 'Card', dishes: [{ id: DISH_PUBLISHED }] },
    });
    expect(lastWrite(german.id)).toEqual({ operation: 'update', references: dishes });
    expect(emptied.revision).toBeGreaterThan(published.revision);
  });

  it('denies viewers any change', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const viewer = tenant('viewer', organizationScope(ORG_A));
    const entry = await service.entries.create(owner, pageInput());
    await expect(service.entries.get(viewer, entry.id)).resolves.toMatchObject({ id: entry.id });
    await expect(
      service.entries.update(viewer, entry.id, { revision: 1, title: 'x' }),
    ).rejects.toThrow(ForbiddenError);
    await expect(service.entries.delete(viewer, entry.id)).rejects.toThrow(ForbiddenError);
  });
});

describe('media', () => {
  it('stores validated uploads per organization', async () => {
    const { service, media } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const asset = await service.media.upload(owner, {
      fileName: 'pasta.png',
      contentType: 'image/png',
      data: PNG,
      alt: 'Pasta',
    });
    expect(asset.storageKey).toBe(`media/${ORG_A}/${asset.id}.png`);
    expect(media.store.files.has(asset.storageKey)).toBe(true);

    const ownerB = tenant('owner', organizationScope(ORG_B));
    await expect(service.media.get(ownerB, asset.id)).rejects.toThrow(NotFoundError);

    await expect(
      service.media.upload(owner, {
        fileName: 'evil.png',
        contentType: 'image/png',
        data: new TextEncoder().encode('<svg onload=alert(1)>'),
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      service.media.upload(owner, { fileName: 'x.svg', contentType: 'image/svg+xml', data: PNG }),
    ).rejects.toThrow(ValidationError);
  });

  it('refuses to delete media that content still uses', async () => {
    const { service } = setup();
    const owner = tenant('owner', organizationScope(ORG_A));
    const asset = await service.media.upload(owner, {
      fileName: 'pasta.png',
      contentType: 'image/png',
      data: PNG,
    });
    const unused = await service.media.upload(owner, {
      fileName: 'spare.png',
      contentType: 'image/png',
      data: PNG,
    });
    const entry = await service.entries.create(
      owner,
      pageInput({
        slug: 'gallery',
        data: { layout: [blockOf('hero', { heading: 'Hi', image: { id: asset.id } })] },
      }),
    );
    await expect(service.media.delete(owner, asset.id)).rejects.toMatchObject({
      code: 'conflict',
      reason: 'media_in_use',
    });
    await expect(service.media.delete(owner, unused.id)).resolves.toBeUndefined();
    await service.entries.delete(owner, entry.id);
    await expect(service.media.delete(owner, asset.id)).resolves.toBeUndefined();
  });

  describe('media scopes', () => {
    const upload = (
      service: ReturnType<typeof setup>['service'],
      user: ReturnType<typeof tenant>,
      scope: { brandId?: string; locationId?: string } = {},
    ) =>
      service.media.upload(user, {
        fileName: 'a.png',
        contentType: 'image/png',
        data: PNG,
        ...scope,
      });

    /** One asset at every scope of organization A, uploaded by its owner. */
    async function seeded() {
      const context = setup();
      const owner = tenant('owner', organizationScope(ORG_A));
      const assets = {
        org: await upload(context.service, owner),
        brandA1: await upload(context.service, owner, { brandId: BRAND_A1 }),
        brandA2: await upload(context.service, owner, { brandId: BRAND_A2 }),
        locationA1: await upload(context.service, owner, {
          brandId: BRAND_A1,
          locationId: LOCATION_A1,
        }),
        locationA1B: await upload(context.service, owner, {
          brandId: BRAND_A1,
          locationId: LOCATION_A1B,
        }),
      };
      return { ...context, owner, assets };
    }
    const ids = (page: { items: { id: string }[] }) => page.items.map((item) => item.id).sort();

    it('stores the scope of an upload', async () => {
      const { assets } = await seeded();
      expect(assets.org).toMatchObject({ brandId: null, locationId: null });
      expect(assets.brandA1).toMatchObject({ brandId: BRAND_A1, locationId: null });
      expect(assets.locationA1).toMatchObject({ brandId: BRAND_A1, locationId: LOCATION_A1 });
    });

    it('gives organization-level roles every asset of their organization only', async () => {
      const { service, owner, assets } = await seeded();
      const all = Object.values(assets)
        .map((asset) => asset.id)
        .sort();
      expect(ids(await service.media.list(owner))).toEqual(all);
      const viewer = tenant('viewer', organizationScope(ORG_A));
      expect(ids(await service.media.list(viewer))).toEqual(all);
      await expect(service.media.updateAlt(viewer, assets.org.id, 'x')).rejects.toThrow(
        ForbiddenError,
      );
      await expect(upload(service, viewer)).rejects.toThrow(ForbiddenError);

      const ownerB = tenant('owner', organizationScope(ORG_B));
      expect(ids(await service.media.list(ownerB))).toEqual([]);
      for (const asset of Object.values(assets)) {
        await expect(service.media.get(ownerB, asset.id)).rejects.toThrow(NotFoundError);
        await expect(service.media.delete(ownerB, asset.id)).rejects.toThrow(NotFoundError);
      }
    });

    it('limits brand roles to their brand and its locations', async () => {
      const { service, assets } = await seeded();
      const manager = tenant('manager', brandScope(ORG_A, BRAND_A1));
      expect(ids(await service.media.list(manager))).toEqual(
        [assets.brandA1.id, assets.locationA1.id, assets.locationA1B.id].sort(),
      );
      // Authorized: own brand and its locations.
      await expect(service.media.get(manager, assets.locationA1B.id)).resolves.toMatchObject({
        id: assets.locationA1B.id,
      });
      await expect(upload(service, manager, { brandId: BRAND_A1 })).resolves.toMatchObject({
        brandId: BRAND_A1,
      });
      await expect(
        upload(service, manager, { brandId: BRAND_A1, locationId: LOCATION_A1 }),
      ).resolves.toMatchObject({ locationId: LOCATION_A1 });
      await expect(
        service.media.updateAlt(manager, assets.brandA1.id, 'Logo'),
      ).resolves.toMatchObject({ alt: 'Logo' });
      await service.media.delete(manager, assets.locationA1.id);
      // Unauthorized: organization level and other brands.
      await expect(upload(service, manager)).rejects.toThrow(ForbiddenError);
      await expect(upload(service, manager, { brandId: BRAND_A2 })).rejects.toThrow(ForbiddenError);
      for (const asset of [assets.org, assets.brandA2]) {
        await expect(service.media.get(manager, asset.id)).rejects.toThrow(NotFoundError);
        await expect(service.media.updateAlt(manager, asset.id, 'x')).rejects.toThrow(
          NotFoundError,
        );
        await expect(service.media.delete(manager, asset.id)).rejects.toThrow(NotFoundError);
      }

      const viewer = tenant('viewer', brandScope(ORG_A, BRAND_A1));
      await expect(service.media.get(viewer, assets.brandA1.id)).resolves.toBeDefined();
      await expect(service.media.delete(viewer, assets.brandA1.id)).rejects.toThrow(ForbiddenError);
    });

    it('limits location roles to their location', async () => {
      const { service, assets } = await seeded();
      const editor = tenant('editor', locationScope(ORG_A, BRAND_A1, LOCATION_A1));
      expect(ids(await service.media.list(editor))).toEqual([assets.locationA1.id]);
      await expect(
        upload(service, editor, { brandId: BRAND_A1, locationId: LOCATION_A1 }),
      ).resolves.toMatchObject({ locationId: LOCATION_A1 });
      await expect(
        service.media.updateAlt(editor, assets.locationA1.id, 'Terrace'),
      ).resolves.toMatchObject({ alt: 'Terrace' });
      await expect(upload(service, editor, { brandId: BRAND_A1 })).rejects.toThrow(ForbiddenError);
      await expect(
        upload(service, editor, { brandId: BRAND_A1, locationId: LOCATION_A1B }),
      ).rejects.toThrow(ForbiddenError);
      for (const asset of [assets.org, assets.brandA1, assets.brandA2, assets.locationA1B]) {
        await expect(service.media.get(editor, asset.id)).rejects.toThrow(NotFoundError);
        await expect(service.media.delete(editor, asset.id)).rejects.toThrow(NotFoundError);
      }
    });

    it('rejects forged or mismatched scope ids', async () => {
      const { service, owner } = await seeded();
      // Location of brand A1 claimed for brand A2.
      await expect(
        upload(service, owner, { brandId: BRAND_A2, locationId: LOCATION_A1 }),
      ).rejects.toThrow(NotFoundError);
      // Ids that do not exist in the organization.
      await expect(upload(service, owner, { brandId: generateId() })).rejects.toThrow(
        NotFoundError,
      );
      await expect(upload(service, owner, { brandId: 'not-a-uuid' })).rejects.toThrow(
        ValidationError,
      );
      const ownerB = tenant('owner', organizationScope(ORG_B));
      await expect(upload(service, ownerB, { brandId: BRAND_A1 })).rejects.toThrow(NotFoundError);
    });

    it('lets editors reference only media they can read', async () => {
      const { service, assets } = await seeded();
      const editor = tenant('editor', brandScope(ORG_A, BRAND_A1));
      const post = (media: string) => ({
        contentType: 'blogPost',
        locale: 'en',
        title: 'News',
        slug: `news-${media.slice(-6)}`,
        brandId: BRAND_A1,
        data: { coverImage: { id: media } },
      });
      await expect(service.entries.create(editor, post(assets.brandA1.id))).resolves.toBeDefined();
      for (const asset of [assets.org, assets.brandA2]) {
        const error = await service.entries
          .create(editor, post(asset.id))
          .catch((caught: unknown) => caught);
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).issues).toContainEqual(
          expect.objectContaining({ message: 'Referenced media not found' }),
        );
      }
    });
  });

  describe('unchanged references (CNT-04)', () => {
    it('lets a scoped editor save an entry whose existing references they cannot read', async () => {
      const { service, assets } = await seededMedia();
      const owner = tenant('owner', organizationScope(ORG_A));
      const editor = tenant('editor', brandScope(ORG_A, BRAND_A1));
      // The owner links organization-wide media into a brand entry.
      const entry = await service.entries.create(owner, {
        contentType: 'blogPost',
        locale: 'en',
        title: 'News',
        slug: 'news',
        brandId: BRAND_A1,
        data: { coverImage: { id: assets.org.id } },
      });
      // The editor cannot read that asset, but may still edit the rest of the entry.
      const renamed = await service.entries.update(editor, entry.id, {
        revision: entry.revision,
        title: 'Weekly news',
      });
      const edited = await service.entries.update(editor, entry.id, {
        revision: renamed.revision,
        data: { coverImage: { id: assets.org.id }, excerpt: 'New dishes' },
      });
      expect(edited.data.coverImage).toEqual({ id: assets.org.id });

      // A reference the editor adds is still checked against what they can read.
      const swapped = await service.entries
        .update(editor, entry.id, {
          revision: edited.revision,
          data: { coverImage: { id: assets.brandA2.id } },
        })
        .catch((caught: unknown) => caught);
      expect(swapped).toBeInstanceOf(ValidationError);
      // Removing it and adding it back counts as adding it.
      const cleared = await service.entries.update(editor, entry.id, {
        revision: edited.revision,
        data: {},
      });
      await expect(
        service.entries.update(editor, entry.id, {
          revision: cleared.revision,
          data: { coverImage: { id: assets.org.id } },
        }),
      ).rejects.toThrow(ValidationError);
    });

    it('checks a known id again when it moves into a field with a stricter content-type rule', async () => {
      const { service } = setup();
      const owner = tenant('owner', organizationScope(ORG_A));
      const page = await service.entries.create(owner, pageInput({ slug: 'about' }));
      const list = await service.entries.create(owner, {
        contentType: 'readingList',
        locale: 'en',
        title: 'Reading',
        slug: 'reading',
        data: { anything: [{ id: page.id }] },
      });
      const error = await service.entries
        .update(owner, list.id, {
          revision: list.revision,
          data: { anything: [{ id: page.id }], posts: [{ id: page.id }] },
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues).toContainEqual(
        expect.objectContaining({
          message: 'Referenced entry has a content type that is not allowed',
        }),
      );
    });

    it('holds known entry references to a content-type rule that a schema change narrowed', async () => {
      const before = setup({ postTypes: ['blogPost', 'page'] });
      const owner = tenant('owner', organizationScope(ORG_A));
      const page = await before.service.entries.create(owner, pageInput({ slug: 'about' }));
      const list = await before.service.entries.create(owner, {
        contentType: 'readingList',
        locale: 'en',
        title: 'Reading',
        slug: 'reading',
        data: { posts: [{ id: page.id }] },
      });
      // A release narrows the field to blog posts; the stored reference is now invalid.
      const after = setup({ entries: before.entries });
      const error = await after.service.entries
        .update(owner, list.id, { revision: list.revision, title: 'Renamed' })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues).toContainEqual(
        expect.objectContaining({
          message: 'Referenced entry has a content type that is not allowed',
        }),
      );
    });

    it('checks only references that are not live yet when publishing', async () => {
      const { service, assets } = await seededMedia();
      const owner = tenant('owner', organizationScope(ORG_A));
      const manager = tenant('manager', brandScope(ORG_A, BRAND_A1));
      const entry = await service.entries.create(owner, {
        contentType: 'blogPost',
        locale: 'en',
        title: 'News',
        slug: 'news',
        brandId: BRAND_A1,
        data: { coverImage: { id: assets.org.id }, body: paragraph('Fresh pasta') },
      });
      // First publication: the manager cannot read the organization-wide asset.
      await expect(
        service.entries.publish(manager, entry.id, { revision: entry.revision }),
      ).rejects.toThrow(ValidationError);
      const live = await service.entries.publish(owner, entry.id, { revision: entry.revision });
      // Once it is live, the manager can change and republish the entry around it.
      const edited = await service.entries.update(manager, entry.id, {
        revision: live.revision,
        title: 'Weekly news',
      });
      await expect(
        service.entries.publish(manager, entry.id, { revision: edited.revision }),
      ).resolves.toMatchObject({ publishedTitle: 'Weekly news' });
    });

    it('restores a version whose references are still in the draft', async () => {
      const { service, assets, entries } = await seededMedia();
      const owner = tenant('owner', organizationScope(ORG_A));
      const editor = tenant('editor', brandScope(ORG_A, BRAND_A1));
      const entry = await service.entries.create(owner, {
        contentType: 'blogPost',
        locale: 'en',
        title: 'News',
        slug: 'news',
        brandId: BRAND_A1,
        data: { coverImage: { id: assets.org.id }, body: paragraph('Fresh pasta') },
      });
      const live = await service.entries.publish(owner, entry.id, { revision: entry.revision });
      const [version] = await entries.listVersions(ORG_A, entry.id);
      if (!version) throw new Error('expected a published version');
      const renamed = await service.entries.update(editor, entry.id, {
        revision: live.revision,
        title: 'Draft title',
      });
      await expect(
        service.entries.restoreVersion(editor, entry.id, version.revision),
      ).resolves.toMatchObject({ title: 'News', revision: renamed.revision + 1 });
      // Without the reference in the draft, restoring it is adding it: checked.
      const current = await service.entries.get(editor, entry.id);
      await service.entries.update(owner, entry.id, {
        revision: current.revision,
        data: { body: paragraph('Fresh pasta') },
      });
      await expect(
        service.entries.restoreVersion(editor, entry.id, version.revision),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe('field flags', () => {
    const owner = () => tenant('owner', organizationScope(ORG_A));
    const product = (data: Record<string, unknown>, overrides: Record<string, unknown> = {}) => ({
      contentType: 'product',
      locale: 'en',
      title: 'Lemonade',
      slug: 'lemonade',
      data,
      ...overrides,
    });

    it('rejects client values for read-only fields and keeps the stored value', async () => {
      const { service } = setup();
      const user = owner();
      await expect(
        service.entries.create(user, product({ name: 'L', sku: 'forged' })),
      ).rejects.toThrow(ValidationError);
      const created = await service.entries.create(user, product({ name: 'L' }));
      expect(created.data.sku).toBe('pending');
      // Omitting the field keeps it; sending the current value is fine.
      const kept = await service.entries.update(user, created.id, {
        revision: created.revision,
        data: { name: 'Lemon' },
      });
      expect(kept.data.sku).toBe('pending');
      const same = await service.entries.update(user, created.id, {
        revision: kept.revision,
        data: { name: 'Lemon', sku: 'pending' },
      });
      expect(same.data.sku).toBe('pending');
      const error = await service.entries
        .update(user, created.id, { revision: same.revision, data: { name: 'x', sku: 'changed' } })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ValidationError);
      expect((error as ValidationError).issues).toContainEqual({
        path: ['sku'],
        message: 'Read-only field',
      });
    });

    it('enforces read-only fields inside blocks', async () => {
      const { service } = setup();
      const user = owner();
      const badge = blockOf('badge', { label: 'New' });
      const created = await service.entries.create(user, product({ name: 'L', layout: [badge] }));
      const stored = (created.data.layout as unknown as BlockInstance[])[0];
      expect(stored?.data.code).toBe('B1');
      const forged = { ...badge, data: { label: 'New', code: 'B9' } };
      const error = await service.entries
        .update(user, created.id, {
          revision: created.revision,
          data: { name: 'L', layout: [forged] },
        })
        .catch((caught: unknown) => caught);
      expect((error as ValidationError).issues).toContainEqual({
        path: ['layout', 0, 'data', 'code'],
        message: 'Read-only field',
      });
    });

    it('applies the flags inside groups and single components by path', async () => {
      const { service } = setup();
      const user = owner();
      await expect(
        service.entries.create(user, product({ details: { origin: 'FR' } })),
      ).rejects.toThrow(ValidationError);
      const created = await service.entries.create(
        user,
        product({ details: { notes: 'n', supplier: 'Acme' }, stamp: { by: 'me' } }),
      );
      expect(created.data.details).toEqual({ origin: 'IT', supplier: 'Acme', notes: 'n' });
      expect(created.data.stamp).toEqual({ by: 'me', checksum: 'c0' });

      // Omitted read-only and hidden values inside the group are kept.
      const updated = await service.entries.update(user, created.id, {
        revision: created.revision,
        data: { details: { notes: 'changed' }, stamp: { by: 'you' } },
      });
      expect(updated.data.details).toEqual({ origin: 'IT', supplier: 'Acme', notes: 'changed' });
      expect(updated.data.stamp).toEqual({ by: 'you', checksum: 'c0' });

      const error = await service.entries
        .update(user, created.id, {
          revision: updated.revision,
          data: { details: { origin: 'ES' }, stamp: { checksum: 'forged' } },
        })
        .catch((caught: unknown) => caught);
      expect((error as ValidationError).issues).toEqual(
        expect.arrayContaining([
          { path: ['details', 'origin'], message: 'Read-only field' },
          { path: ['stamp', 'checksum'], message: 'Read-only field' },
        ]),
      );
    });

    it('does not enforce flags inside arrays (items have no stable identity)', async () => {
      // Documented product decision (FIELD_SYSTEM.md): editor hint only.
      const { service } = setup();
      const created = await service.entries.create(
        owner(),
        product({ variants: [{ code: 'client-value' }] }),
      );
      expect(created.data.variants).toEqual([{ code: 'client-value' }]);
    });

    it('keeps hidden field values that a client omits, but lets clients set them', async () => {
      const { service } = setup();
      const user = owner();
      const created = await service.entries.create(user, product({ name: 'L', note: 'internal' }));
      const omitted = await service.entries.update(user, created.id, {
        revision: created.revision,
        data: { name: 'Lemon' },
      });
      expect(omitted.data.note).toBe('internal');
      const changed = await service.entries.update(user, created.id, {
        revision: omitted.revision,
        data: { name: 'Lemon', note: 'changed' },
      });
      expect(changed.data.note).toBe('changed');
      // Hidden fields are still delivered.
      await service.entries.publish(user, created.id);
      const delivered = await service.delivery.get(ORG_A, {
        contentType: 'product',
        locale: 'en',
        slug: 'lemonade',
      });
      expect(delivered.data.note).toBe('changed');
    });

    it('shares non-localized fields across the locale variants of a document', async () => {
      const { service, entries } = setup();
      const user = owner();
      const english = await service.entries.create(user, product({ name: 'Lemonade', price: 3 }));
      const german = await service.entries.create(
        user,
        product(
          { name: 'Limonade', price: 99 },
          { locale: 'de', slug: 'limonade', documentId: english.documentId },
        ),
      );
      // A new translation takes over the document's shared values.
      expect(german.data.price).toBe(3);
      expect(german.data.name).toBe('Limonade');

      await service.entries.update(user, english.id, {
        revision: english.revision,
        data: { name: 'Lemonade', price: 4 },
      });
      const synced = await entries.findById(ORG_A, german.id);
      expect(synced?.data.price).toBe(4);
      expect(synced?.data.name).toBe('Limonade');
      expect(synced?.revision).toBe(german.revision + 1);

      // Localized fields stay per locale.
      const renamed = await service.entries.update(user, german.id, {
        revision: german.revision + 1,
        data: { name: 'Zitronenlimonade', price: 4 },
      });
      expect(renamed.data.name).toBe('Zitronenlimonade');
      expect((await entries.findById(ORG_A, english.id))?.data.name).toBe('Lemonade');
    });
  });
});
