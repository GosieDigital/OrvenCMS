import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ContentDraft } from '../../lib/domain';
import { TEST_NOW, createTestServices } from '../../test/service-context';
import { setCollectionEntries } from './collections.service';
import { bulkUpdateContent, getContent, listContent, saveContent } from './content.service';
import { changeUserRole, inviteUser } from './people.service';
import { deleteTerm, saveTerm } from './taxonomy.service';

let services: ReturnType<typeof createTestServices>;
beforeAll(() => {
  services = createTestServices();
});
afterAll(() => services.cleanup());

function draft(overrides: Partial<ContentDraft> = {}): ContentDraft {
  const author = services.repo.authors.list(services.journal.workspace.id)[0];
  if (!author) throw new Error('No author seeded');
  return {
    title: 'Testing the smoker',
    slug: `testing-the-smoker-${Math.random().toString(36).slice(2, 8)}`,
    excerpt: '',
    body: 'Oak, then apple wood.',
    type: 'article',
    authorId: author.id,
    categoryId: null,
    tagIds: [],
    featuredMediaId: null,
    seoTitle: '',
    seoDescription: '',
    ...overrides,
  };
}

describe('seed', () => {
  it('creates at least 100 entries in the journal workspace', () => {
    const result = listContent(services.journal, {});
    expect(result.total).toBeGreaterThanOrEqual(100);
  });
});

describe('content list', () => {
  it('filters by status and sorts on the server', () => {
    const result = listContent(services.journal, {
      status: ['published'],
      sort: 'title',
      dir: 'asc',
      size: 25,
    });
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.every((r) => r.status === 'published')).toBe(true);
    const titles = result.rows.map((r) => r.title.toLowerCase());
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
  });

  it('paginates without overlap', () => {
    const first = listContent(services.journal, { size: 25, page: 1 });
    const second = listContent(services.journal, { size: 25, page: 2 });
    const overlap = first.rows.filter((r) => second.rows.some((s) => s.id === r.id));
    expect(overlap).toEqual([]);
    expect(first.pageCount).toBe(Math.ceil(first.total / 25));
  });

  it('never returns another workspace’s entries', () => {
    const docIds = new Set(listContent(services.docs, { size: 250 }).rows.map((r) => r.id));
    const journalRows = listContent(services.journal, { size: 250 }).rows;
    expect(journalRows.some((r) => docIds.has(r.id))).toBe(false);
    const someDoc = [...docIds][0];
    expect(someDoc && getContent(services.journal, someDoc)).toBeNull();
  });
});

describe('saving content', () => {
  it('creates a draft, then publishes it', () => {
    const created = saveContent(services.journal, { intent: 'save', draft: draft() });
    if (!created.ok) throw new Error(created.message);
    expect(created.created).toBe(true);
    expect(created.entry.status).toBe('draft');

    const published = saveContent(services.journal, {
      id: created.entry.id,
      intent: 'publish',
      draft: draft({ slug: created.entry.slug }),
      expectedUpdatedAt: created.entry.updatedAt,
    });
    if (!published.ok) throw new Error(published.message);
    expect(published.entry.status).toBe('published');
    expect(published.entry.publishedAt).toBe(TEST_NOW.toISOString());
  });

  it('rejects a slug another entry uses, on the slug field', () => {
    const taken = listContent(services.journal, { size: 25 }).rows[0];
    if (!taken) throw new Error('No entries');
    const result = saveContent(services.journal, {
      intent: 'save',
      draft: draft({ slug: taken.slug }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.slug).toMatch(/already uses this slug/);
  });

  it('refuses to overwrite newer changes', () => {
    const created = saveContent(services.journal, { intent: 'save', draft: draft() });
    if (!created.ok) throw new Error(created.message);
    const stale = saveContent(services.journal, {
      id: created.entry.id,
      intent: 'save',
      draft: draft({ slug: created.entry.slug, title: 'Older copy' }),
      expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.code).toBe('conflict');
  });

  it('rejects tags from another workspace', () => {
    const foreignTag = services.repo.tags.list(services.docs.workspace.id)[0];
    if (!foreignTag) throw new Error('No docs tags');
    const result = saveContent(services.journal, {
      intent: 'save',
      draft: draft({ tagIds: [foreignTag.id] }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.tagIds).toBeTruthy();
  });

  it('keeps a schedule on a plain save', () => {
    const when = new Date(TEST_NOW.getTime() + 86_400_000).toISOString();
    const scheduled = saveContent(services.journal, {
      intent: 'schedule',
      draft: draft(),
      scheduledFor: when,
    });
    if (!scheduled.ok) throw new Error(scheduled.message);
    const saved = saveContent(services.journal, {
      id: scheduled.entry.id,
      intent: 'save',
      draft: draft({ slug: scheduled.entry.slug, title: 'Testing the smoker, again' }),
    });
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.entry.status).toBe('scheduled');
    expect(saved.entry.scheduledFor).toBe(when);
  });
});

describe('bulk actions', () => {
  it('keeps the publication date of published entries and restamps unpublished ones', () => {
    const entry = listContent(services.journal, { status: ['published'], size: 25 }).rows[0];
    if (!entry?.publishedAt) throw new Error('No published entry');
    const original = entry.publishedAt;
    expect(bulkUpdateContent(services.journal, [entry.id], 'publish').ok).toBe(true);
    expect(getContent(services.journal, entry.id)?.publishedAt).toBe(original);
    // Unpublishing returns the entry to draft and clears the date; publishing again stamps now.
    expect(bulkUpdateContent(services.journal, [entry.id], 'unpublish').ok).toBe(true);
    expect(getContent(services.journal, entry.id)?.publishedAt).toBeNull();
    expect(bulkUpdateContent(services.journal, [entry.id], 'publish').ok).toBe(true);
    expect(getContent(services.journal, entry.id)?.publishedAt).toBe(TEST_NOW.toISOString());
  });

  it('only touches entries in the current workspace', () => {
    const docEntry = listContent(services.docs, { size: 25 }).rows[0];
    if (!docEntry) throw new Error('No docs entry');
    const result = bulkUpdateContent(services.journal, [docEntry.id], 'delete');
    expect(result.ok).toBe(false);
    expect(getContent(services.docs, docEntry.id)).not.toBeNull();
  });
});

describe('taxonomy counts', () => {
  it('counts entries and published entries per category and tag', () => {
    const ws = services.journal.workspace.id;
    const all = listContent(services.journal, { size: 250, page: 1 });
    const categories = services.repo.categories.list(ws);
    const withEntries = categories.find((c) => c.entryCount > 0);
    if (!withEntries) throw new Error('No category has entries');
    const filtered = listContent(services.journal, { category: withEntries.id, size: 250 });
    expect(withEntries.entryCount).toBe(filtered.total);
    const published = listContent(services.journal, {
      category: withEntries.id,
      status: ['published'],
      size: 250,
    });
    expect(withEntries.publishedCount).toBe(published.total);

    const tag = services.repo.tags.list(ws).find((t) => t.entryCount > 0);
    if (!tag) throw new Error('No tag has entries');
    expect(listContent(services.journal, { tag: tag.id, size: 250 }).total).toBe(tag.entryCount);
    expect(all.total).toBeGreaterThan(0);
  });

  it('creates, rejects a duplicate slug, and deletes a term', () => {
    const created = saveTerm(services.journal, 'category', {
      name: 'Night markets',
      slug: 'night-markets',
      description: '',
    });
    expect(created.ok).toBe(true);
    const duplicate = saveTerm(services.journal, 'category', {
      name: 'Night markets 2',
      slug: 'night-markets',
      description: '',
    });
    expect(duplicate.ok).toBe(false);
    if (created.ok) expect(deleteTerm(services.journal, 'category', created.id).ok).toBe(true);
  });
});

describe('collections', () => {
  it('stores entries in the given order', () => {
    const ws = services.journal.workspace.id;
    const collection = services.repo.collections.list(ws)[0];
    if (!collection) throw new Error('No collection');
    const ids = listContent(services.journal, { size: 25 })
      .rows.slice(0, 3)
      .map((r) => r.id);
    const reversed = [...ids].reverse();
    expect(setCollectionEntries(services.journal, collection.id, reversed).ok).toBe(true);
    expect(services.repo.collections.get(ws, collection.id)?.entries.map((e) => e.id)).toEqual(
      reversed,
    );
  });

  it('refuses entries from another workspace', () => {
    const ws = services.journal.workspace.id;
    const collection = services.repo.collections.list(ws)[0];
    const docEntry = listContent(services.docs, { size: 25 }).rows[0];
    if (!collection || !docEntry) throw new Error('Missing seed data');
    expect(setCollectionEntries(services.journal, collection.id, [docEntry.id]).ok).toBe(false);
  });
});

describe('people', () => {
  it('keeps at least one owner', () => {
    const result = changeUserRole(services.journal, 'usr_local', 'editor');
    expect(result.ok).toBe(false);
  });

  it('never invites an owner, and rejects a duplicate email', () => {
    expect(
      inviteUser(services.journal, {
        name: 'New',
        email: 'new@example.com',
        title: '',
        role: 'owner',
      }).ok,
    ).toBe(false);
    const existing = services.repo.users.list()[0];
    if (!existing) throw new Error('No users');
    const duplicate = inviteUser(services.journal, {
      name: 'Twin',
      email: existing.email,
      title: '',
      role: 'editor',
    });
    expect(duplicate.ok).toBe(false);
  });
});
