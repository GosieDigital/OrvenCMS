import { sql } from 'drizzle-orm';
import type { Db } from '../db/client.server';
import * as t from '../db/schema';
import { createLocalDiskStorage } from '../storage/storage.server';
import {
  countWords,
  slugify,
  type ActivityAction,
  type ContentStatus,
  type ContentType,
} from '../../lib/domain';
import {
  CODE_SAMPLES,
  DOC_MEDIA_SUBJECTS,
  DOC_PARAGRAPHS,
  DOCS,
  JOURNAL,
  MEDIA_SUBJECTS,
  PARAGRAPHS,
  PEOPLE,
} from './corpus';
import { renderPlateSvg, renderSimplePdf } from './plates';

export interface SeedOptions {
  storageRoot: string;
  /** Number of journal entries. The docs workspace gets about a tenth of it. */
  journalEntries?: number;
  seed?: number;
  /** Reference "now", so tests can produce stable relative dates. */
  now?: Date;
}

export interface SeedSummary {
  workspaces: number;
  entries: number;
  media: number;
  activity: number;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function createRandom(seed: number) {
  const next = mulberry32(seed);
  const int = (min: number, max: number) => Math.floor(next() * (max - min + 1)) + min;
  const pick = <T>(items: readonly T[]): T => items[int(0, items.length - 1)] as T;
  const chance = (p: number) => next() < p;
  const sample = <T>(items: readonly T[], count: number): T[] => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = int(0, i);
      [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
    }
    return copy.slice(0, count);
  };
  const weighted = <T extends string>(weights: Record<T, number>): T => {
    const entries = Object.entries(weights) as [T, number][];
    const total = entries.reduce((sum, [, w]) => sum + w, 0);
    let roll = next() * total;
    for (const [key, w] of entries) {
      roll -= w;
      if (roll <= 0) return key;
    }
    return entries[entries.length - 1]![0];
  };
  return { next, int, pick, chance, sample, weighted };
}

type Random = ReturnType<typeof createRandom>;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const DAY = 86_400_000;

function journalTitle(r: Random, type: ContentType): string {
  const J = JOURNAL;
  const ingredient = r.pick(J.ingredients);
  const other = r.pick(J.ingredients.filter((i) => i !== ingredient));
  const season = r.pick(J.seasons);
  switch (type) {
    case 'recipe':
      return r.pick([
        `Recipe: ${r.pick(J.dishes)}`,
        `${cap(r.pick(J.dishes))}, step by step`,
        `A simple ${ingredient} pickle`,
        `${season} bake: ${ingredient} and ${other}`,
        `Staff supper: ${ingredient} with ${other}`,
      ]);
    case 'guide':
      return r.pick([
        `A guide to pairing ${r.pick(J.wines)} with ${r.pick(J.dishes)}`,
        `How to store ${ingredient} at home`,
        `${r.int(3, 9)} ways to use leftover ${ingredient}`,
        `Buying ${ingredient}: what to look for`,
        `A beginner's guide to ${r.pick(['fermentation', 'curing', 'preserving', 'sourdough', 'smoking'])} with ${ingredient}`,
      ]);
    case 'news':
      return r.pick([
        `${r.pick(J.venues)} introduces a ${season.toLowerCase()} tasting menu`,
        `${cap(r.pick(J.venues))} hosts a supper with ${r.pick(J.producers)}`,
        `New ${season.toLowerCase()} opening hours at ${r.pick(J.venues)}`,
        `${cap(r.pick(J.venues))} adds ${ingredient} to the bar menu`,
        `Booking opens for ${season.toLowerCase()} suppers at ${r.pick(J.venues)}`,
      ]);
    case 'page':
      return r.pick([
        `Visit ${r.pick(J.venues)}`,
        'Private dining',
        'Allergens and dietary information',
        'Careers in the kitchens',
        'Our producers',
        'Gift vouchers',
        'Sustainability commitments',
      ]);
    default:
      return r.pick([
        `How ${r.pick(J.producers)} supplies ${ingredient} for our ${season.toLowerCase()} menu`,
        `Inside the ${r.pick(J.places)}: a morning with our ${r.pick(J.roles)}`,
        `What we learned cooking ${ingredient} over open fire`,
        `${season} notes: ${ingredient} and ${other}`,
        `Why we stopped buying ${ingredient} out of season`,
        `A week on the ${r.pick(J.places)} rota`,
        `The case for ${ingredient}`,
        `${cap(ingredient)}, from ${r.pick(J.producers)} to the pass`,
      ]);
  }
}

function docsTitle(r: Random, type: ContentType, index: number): string {
  const topic = r.pick(DOCS.topics);
  switch (type) {
    case 'news':
      return `OrvenCMS 0.${Math.floor(index / 6) + 1}.${index % 6} release notes`;
    case 'page':
      return `API reference: ${topic}`;
    case 'article':
      return r.pick([
        `Designing ${topic} for multi-tenant teams`,
        `Lessons from rebuilding ${topic}`,
        `Why ${topic} work the way they do`,
      ]);
    default:
      return r.pick([
        `Getting started with ${topic}`,
        `How to configure ${topic}`,
        `Using OrvenCMS with ${r.pick(DOCS.frameworks)}`,
        `Troubleshooting ${topic}`,
        `${cap(topic)} in depth`,
        `Migrating ${topic} from a previous release`,
      ]);
  }
}

function journalBody(r: Random, type: ContentType, title: string): string {
  const paras = r.sample(PARAGRAPHS, 6);
  const heading = () =>
    r.pick([
      'The work',
      'Where it comes from',
      'On the plate',
      'What changes next',
      'Notes from the pass',
      'At home',
    ]);
  const lines: string[] = [paras[0]!, '', `## ${heading()}`, '', paras[1]!, '', paras[2]!, ''];
  if (type === 'recipe') {
    const items = r.sample(JOURNAL.ingredients, r.int(4, 6));
    lines.push('## Ingredients', '', '| Ingredient | Quantity |', '| --- | --- |');
    for (const item of items) lines.push(`| ${cap(item)} | ${r.int(1, 8) * 50} g |`);
    lines.push('', '## Method', '');
    const steps = [
      'Weigh everything before you start and bring it to room temperature.',
      `Prepare the ${items[0]}: trim, wash and dry it thoroughly.`,
      'Heat a heavy pan until a drop of water skips across it.',
      `Cook the ${items[1]} gently, without colour, until just tender.`,
      'Season, taste, and adjust the acidity with a little vinegar.',
      'Rest for five minutes before serving.',
    ];
    steps.slice(0, r.int(4, 6)).forEach((s, i) => lines.push(`${i + 1}. ${s}`));
    lines.push('');
  } else {
    lines.push(`## ${heading()}`, '', paras[3]!, '');
    lines.push(
      ...r.sample(
        [
          `- Order ${r.pick(JOURNAL.ingredients)} two days ahead.`,
          `- Keep the **${r.pick(JOURNAL.ingredients)}** cold until the last moment.`,
          '- Taste at every stage, not only at the end.',
          '- Write down what changed between batches.',
          `- Ask ${r.pick(JOURNAL.producers)} what is best this week.`,
        ],
        3,
      ),
      '',
    );
  }
  if (r.chance(0.5)) {
    lines.push(`> ${paras[4]}`, `> — our ${r.pick(JOURNAL.roles)}`, '');
  }
  lines.push(
    paras[5]!,
    '',
    `*${title} is part of the ${r.pick(JOURNAL.seasons).toLowerCase()} series.*`,
  );
  return lines.join('\n');
}

function docsBody(r: Random, type: ContentType): string {
  const paras = r.sample(DOC_PARAGRAPHS, 5);
  const code = r.sample(CODE_SAMPLES, 2);
  const lines = [paras[0]!, '', '## Overview', '', paras[1]!, ''];
  lines.push('```' + code[0]!.lang, code[0]!.code, '```', '');
  if (type === 'news') {
    lines.push('## Changes', '');
    lines.push(
      '- **Added**: scheduled publishing for every content type.',
      '- **Fixed**: preview links now expire after 30 minutes.',
      '- **Changed**: the SDK returns `null` for missing references instead of throwing.',
      '',
    );
  } else {
    lines.push('## Configuration', '', '| Option | Default | Description |', '| --- | --- | --- |');
    lines.push(
      '| `timeoutMs` | `10000` | Request timeout in milliseconds. |',
      '| `retries` | `2` | Retries for idempotent requests. |',
      '| `locale` | `en` | Fallback locale for localized fields. |',
      '',
    );
    lines.push(paras[2]!, '', '```' + code[1]!.lang, code[1]!.code, '```', '');
  }
  lines.push(
    '## Next steps',
    '',
    paras[3]!,
    '',
    `See also: [the architecture overview](/docs/architecture) and \`${r.pick(DOCS.topics)}\`.`,
  );
  return lines.join('\n');
}

function excerptFrom(body: string): string {
  const first = body.split('\n').find((line) => line.trim().length > 0) ?? '';
  const sentences = first.match(/[^.!?]+[.!?]/g) ?? [first];
  let excerpt = '';
  for (const s of sentences) {
    if ((excerpt + s).length > 220) break;
    excerpt += s;
  }
  return (excerpt || first.slice(0, 220)).trim();
}

const STATUS_WEIGHTS: Record<ContentStatus, number> = {
  published: 58,
  draft: 18,
  in_review: 7,
  scheduled: 6,
  archived: 11,
};

const ACTOR_BY_AUTHOR = Object.fromEntries(PEOPLE.authors.map(([id, , userId]) => [id, userId]));

interface ActivityDraft {
  workspaceId: string;
  actorId: string | null;
  action: ActivityAction;
  subjectType: (typeof t.activity.$inferInsert)['subjectType'];
  subjectId: string | null;
  subjectLabel: string;
  detail?: string | null;
  createdAt: string;
}

export function seedDatabase(db: Db, options: SeedOptions): SeedSummary {
  const r = createRandom(options.seed ?? 20261211);
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const iso = (ms: number) => new Date(ms).toISOString();
  const storage = createLocalDiskStorage(options.storageRoot);
  const journalCount = options.journalEntries ?? 1200;

  const activities: ActivityDraft[] = [];
  let entryTotal = 0;
  let mediaTotal = 0;
  let activityId = 0;

  db.transaction((tx) => {
    tx.run(sql`DELETE FROM activity`);
    tx.run(sql`DELETE FROM collection_entries`);
    tx.run(sql`DELETE FROM collections`);
    tx.run(sql`DELETE FROM content_tags`);
    tx.run(sql`DELETE FROM content_entries`);
    tx.run(sql`DELETE FROM media`);
    tx.run(sql`DELETE FROM tags`);
    tx.run(sql`DELETE FROM categories`);
    tx.run(sql`DELETE FROM settings`);
    tx.run(sql`DELETE FROM authors`);
    tx.run(sql`DELETE FROM users`);
    tx.run(sql`DELETE FROM workspaces`);

    PEOPLE.users.forEach(([id, name, email, title, role], i) => {
      tx.insert(t.users)
        .values({
          id,
          name,
          email,
          title,
          role,
          status: i === PEOPLE.users.length - 1 ? 'invited' : 'active',
          lastActiveAt: i === PEOPLE.users.length - 1 ? null : iso(nowMs - r.int(0, 20 * DAY)),
          createdAt: iso(nowMs - (600 - i * 20) * DAY),
        })
        .run();
    });
    for (const [id, name, userId, bio] of PEOPLE.authors) {
      tx.insert(t.authors)
        .values({
          id,
          name,
          slug: slugify(name),
          email: userId ? (PEOPLE.users.find((u) => u[0] === userId)?.[2] ?? '') : '',
          bio,
          userId,
          createdAt: iso(nowMs - 580 * DAY),
        })
        .run();
    }

    const plans = [
      {
        ws: JOURNAL.workspace,
        corpus: 'journal' as const,
        count: journalCount,
        categories: JOURNAL.categories,
        tags: JOURNAL.tags,
        authorIds: [
          'aut_mara',
          'aut_tomas',
          'aut_aiko',
          'aut_kwame',
          'aut_rhys',
          'aut_guest_ellis',
          'aut_guest_noor',
        ],
        typeWeights: { article: 44, recipe: 22, guide: 16, news: 14, page: 4 } as Record<
          ContentType,
          number
        >,
        mediaSubjects: MEDIA_SUBJECTS,
      },
      {
        ws: DOCS.workspace,
        corpus: 'docs' as const,
        count: Math.max(20, Math.round(journalCount / 8)),
        categories: DOCS.categories,
        tags: DOCS.tags,
        authorIds: ['aut_ines', 'aut_priya', 'aut_tomas'],
        typeWeights: { guide: 55, page: 15, news: 15, article: 15, recipe: 0 } as Record<
          ContentType,
          number
        >,
        mediaSubjects: DOC_MEDIA_SUBJECTS,
      },
    ];

    for (const plan of plans) {
      const wsId = plan.ws.id;
      tx.insert(t.workspaces)
        .values({ ...plan.ws, createdAt: iso(nowMs - 600 * DAY) })
        .run();

      const categoryIds = plan.categories.map(([name, description], i) => {
        const id = `cat_${plan.corpus}_${i}`;
        tx.insert(t.categories)
          .values({
            id,
            workspaceId: wsId,
            name,
            slug: slugify(name),
            description,
            createdAt: iso(nowMs - 590 * DAY),
          })
          .run();
        return id;
      });
      const tagIds = plan.tags.map((name, i) => {
        const id = `tag_${plan.corpus}_${i}`;
        tx.insert(t.tags)
          .values({
            id,
            workspaceId: wsId,
            name,
            slug: slugify(name),
            createdAt: iso(nowMs - 590 * DAY),
          })
          .run();
        return id;
      });

      // Media: generated plates (SVG) and two PDFs, written through the storage adapter.
      const mediaIds: string[] = [];
      const mediaCount = plan.corpus === 'journal' ? 36 : 12;
      for (let i = 0; i < mediaCount; i++) {
        const subject = plan.mediaSubjects[i % plan.mediaSubjects.length]!;
        const variant = Math.floor(i / plan.mediaSubjects.length) + 1;
        const id = `med_${plan.corpus}_${i}`;
        const filename = `${slugify(subject)}-${String(variant).padStart(2, '0')}.svg`;
        const svg = renderPlateSvg({
          seed: i * 7919 + (plan.corpus === 'docs' ? 13 : 0),
          title: subject,
        });
        const bytes = new TextEncoder().encode(svg);
        const storageKey = `${wsId}/${id}/${filename}`;
        storage.putSync(storageKey, bytes);
        const createdAt = iso(nowMs - r.int(1, 500) * DAY - r.int(0, DAY));
        const uploader = r.pick(['usr_rhys', 'usr_aiko', 'usr_tomas', 'usr_ines']);
        tx.insert(t.media)
          .values({
            id,
            workspaceId: wsId,
            filename,
            title: variant > 1 ? `${subject} (${variant})` : subject,
            alt: `${subject}, generated placeholder plate`,
            mimeType: 'image/svg+xml',
            sizeBytes: bytes.byteLength,
            width: 1600,
            height: 1000,
            storageKey,
            uploadedById: uploader,
            createdAt,
          })
          .run();
        activities.push({
          workspaceId: wsId,
          actorId: uploader,
          action: 'uploaded',
          subjectType: 'media',
          subjectId: id,
          subjectLabel: filename,
          createdAt,
        });
        mediaIds.push(id);
      }
      for (const [i, title] of (plan.corpus === 'journal'
        ? ['Autumn menu', 'Wine list']
        : ['Deployment checklist', 'API quick reference']
      ).entries()) {
        const id = `med_${plan.corpus}_pdf_${i}`;
        const filename = `${slugify(title)}.pdf`;
        const bytes = renderSimplePdf(title);
        const storageKey = `${wsId}/${id}/${filename}`;
        storage.putSync(storageKey, bytes);
        tx.insert(t.media)
          .values({
            id,
            workspaceId: wsId,
            filename,
            title,
            alt: '',
            mimeType: 'application/pdf',
            sizeBytes: bytes.byteLength,
            width: null,
            height: null,
            storageKey,
            uploadedById: 'usr_tomas',
            createdAt: iso(nowMs - r.int(5, 120) * DAY),
          })
          .run();
      }
      mediaTotal += mediaCount + 2;

      const usedSlugs = new Set<string>();
      const entryIds: {
        id: string;
        type: ContentType;
        categoryId: string | null;
        status: ContentStatus;
        views: number;
        tagIds: string[];
        createdAt: string;
      }[] = [];

      for (let i = 0; i < plan.count; i++) {
        let type = r.weighted(plan.typeWeights);
        const draw = () =>
          plan.corpus === 'journal' ? journalTitle(r, type) : docsTitle(r, type, i);
        let title = draw();
        let slug = slugify(title);
        for (let attempt = 1; usedSlugs.has(slug); attempt++) {
          if (type === 'page' && attempt > 4)
            type = plan.corpus === 'journal' ? 'article' : 'guide';
          title = attempt < 40 ? draw() : `${draw()} (${attempt - 38})`;
          slug = slugify(title);
        }
        usedSlugs.add(slug);

        const status = type === 'page' && r.chance(0.7) ? 'published' : r.weighted(STATUS_WEIGHTS);
        const createdMs = nowMs - Math.floor(Math.pow(r.next(), 0.8) * 540 * DAY) - r.int(0, DAY);
        const age = nowMs - createdMs;
        const updatedMs =
          status === 'draft' || status === 'in_review'
            ? Math.min(nowMs - r.int(0, 3 * DAY), createdMs + r.int(0, Math.max(DAY, age)))
            : createdMs + Math.floor(r.next() * age * 0.6);
        const publishedMs =
          status === 'published' || status === 'archived'
            ? createdMs +
              Math.floor((updatedMs - createdMs) * r.next() * 0.5) +
              r.int(DAY / 4, 2 * DAY)
            : null;
        const scheduledMs =
          status === 'scheduled' ? nowMs + r.int(1, 40) * DAY + r.int(0, DAY) : null;

        const body = plan.corpus === 'journal' ? journalBody(r, type, title) : docsBody(r, type);
        const excerpt = excerptFrom(body);
        const authorId = r.pick(plan.authorIds);
        const categoryId =
          type === 'page' && plan.corpus === 'journal'
            ? r.chance(0.5)
              ? categoryIds[4]!
              : null
            : r.pick(categoryIds);
        const ageDays = publishedMs ? Math.max(1, (nowMs - publishedMs) / DAY) : 0;
        const popularity = Math.exp(r.next() * 3.2);
        const views =
          status === 'published' || status === 'archived'
            ? Math.round(
                popularity * (40 + Math.sqrt(ageDays) * 35) * (type === 'recipe' ? 1.8 : 1),
              )
            : 0;
        const id = `ent_${plan.corpus}_${String(i).padStart(4, '0')}`;
        const entryTags = r.sample(tagIds, r.int(0, 4));

        tx.insert(t.contentEntries)
          .values({
            id,
            workspaceId: wsId,
            type,
            title,
            slug,
            excerpt,
            body,
            status,
            authorId,
            categoryId,
            featuredMediaId: r.chance(0.72) ? r.pick(mediaIds) : null,
            seoTitle: status === 'draft' && r.chance(0.5) ? '' : title.slice(0, 70),
            seoDescription: status === 'draft' && r.chance(0.5) ? '' : excerpt.slice(0, 160),
            scheduledFor: scheduledMs ? iso(scheduledMs) : null,
            publishedAt: publishedMs ? iso(Math.min(publishedMs, nowMs - 1000)) : null,
            wordCount: countWords(body),
            views,
            createdAt: iso(createdMs),
            updatedAt: iso(Math.min(Math.max(updatedMs, createdMs), nowMs - 1000)),
          })
          .run();
        for (const tagId of entryTags) {
          tx.insert(t.contentTags).values({ entryId: id, tagId }).run();
        }
        entryIds.push({
          id,
          type,
          categoryId,
          status,
          views,
          tagIds: entryTags,
          createdAt: iso(createdMs),
        });

        const actor = ACTOR_BY_AUTHOR[authorId] ?? 'usr_tomas';
        const base = {
          workspaceId: wsId,
          subjectType: 'content' as const,
          subjectId: id,
          subjectLabel: title,
        };
        activities.push({ ...base, actorId: actor, action: 'created', createdAt: iso(createdMs) });
        if (status === 'in_review') {
          activities.push({
            ...base,
            actorId: actor,
            action: 'submitted',
            createdAt: iso(updatedMs),
          });
        }
        if (publishedMs) {
          activities.push({
            ...base,
            actorId: r.pick(['usr_local', 'usr_tomas']),
            action: 'published',
            createdAt: iso(Math.min(publishedMs, nowMs - 1000)),
          });
        }
        if (updatedMs - createdMs > DAY && status !== 'in_review') {
          activities.push({
            ...base,
            actorId: r.chance(0.6) ? actor : 'usr_lena',
            action: 'updated',
            createdAt: iso(Math.min(updatedMs, nowMs - 1000)),
          });
        }
        if (status === 'scheduled' && scheduledMs) {
          activities.push({
            ...base,
            actorId: 'usr_tomas',
            action: 'scheduled',
            detail: iso(scheduledMs),
            createdAt: iso(Math.min(nowMs - r.int(1, 5) * DAY, nowMs)),
          });
        }
        if (status === 'archived') {
          activities.push({
            ...base,
            actorId: 'usr_tomas',
            action: 'archived',
            createdAt: iso(Math.min(updatedMs + DAY, nowMs - 1000)),
          });
        }
      }
      entryTotal += plan.count;

      // Collections built from the entries above.
      const published = entryIds.filter((e) => e.status === 'published');
      const collectionPlans =
        plan.corpus === 'journal'
          ? [
              [
                'Autumn menu launch',
                'Everything for the autumn menu change: menu notes, producers and recipes.',
                published.filter((e) => e.categoryId === categoryIds[3]),
              ],
              [
                'Producer profiles',
                'Long reads on the farms, fishers and makers we buy from.',
                published.filter((e) => e.categoryId === categoryIds[1]),
              ],
              [
                "Editor's picks",
                'The most-read stories, chosen for the homepage rail.',
                [...published].sort((a, b) => b.views - a.views),
              ],
              [
                'Recipes for the weekend',
                'Recipes that work in a home kitchen.',
                published.filter((e) => e.type === 'recipe'),
              ],
              [
                'Staff stories',
                'Profiles of the people in the kitchens and on the floor.',
                published.filter((e) => e.categoryId === categoryIds[7]),
              ],
              [
                'Newsletter: December',
                'Draft running order for the December newsletter.',
                entryIds.filter((e) => e.status !== 'archived'),
              ],
            ]
          : [
              [
                'Start here',
                'The getting-started path for new developers.',
                published.filter((e) => e.categoryId === categoryIds[0]),
              ],
              [
                'Delivery API path',
                'Guides for reading published content from a frontend.',
                published.filter((e) => e.categoryId === categoryIds[2]),
              ],
              [
                'Release history',
                'Every release note, newest first.',
                published.filter((e) => e.type === 'news'),
              ],
            ];
      collectionPlans.forEach(([name, description, members], i) => {
        const id = `col_${plan.corpus}_${i}`;
        const createdAt = iso(nowMs - r.int(20, 200) * DAY);
        tx.insert(t.collections)
          .values({
            id,
            workspaceId: wsId,
            name: name as string,
            slug: slugify(name as string),
            description: description as string,
            createdAt,
            updatedAt: iso(nowMs - r.int(0, 15) * DAY),
          })
          .run();
        (members as typeof entryIds).slice(0, r.int(6, 14)).forEach((entry, position) => {
          tx.insert(t.collectionEntries)
            .values({ collectionId: id, entryId: entry.id, position })
            .run();
        });
        activities.push({
          workspaceId: wsId,
          actorId: 'usr_tomas',
          action: 'created',
          subjectType: 'collection',
          subjectId: id,
          subjectLabel: name as string,
          createdAt,
        });
      });

      const settings: Record<string, unknown> = {
        defaultContentType: plan.corpus === 'journal' ? 'article' : 'guide',
        defaultAuthorId: plan.authorIds[0],
        previewBaseUrl:
          plan.corpus === 'journal'
            ? 'https://journal.harbourhearth.example'
            : 'https://docs.orven.example',
        notificationsReadAt: iso(nowMs - 3 * DAY),
      };
      for (const [key, value] of Object.entries(settings)) {
        tx.insert(t.settings)
          .values({ workspaceId: wsId, key, value: JSON.stringify(value) })
          .run();
      }
    }

    activities.push({
      workspaceId: JOURNAL.workspace.id,
      actorId: 'usr_local',
      action: 'invited',
      subjectType: 'user',
      subjectId: 'usr_sam',
      subjectLabel: 'Sam Okafor',
      createdAt: iso(nowMs - 2 * DAY),
    });

    activities.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const a of activities) {
      activityId += 1;
      tx.insert(t.activity)
        .values({ id: `act_${String(activityId).padStart(6, '0')}`, detail: null, ...a })
        .run();
    }
  });

  return { workspaces: 2, entries: entryTotal, media: mediaTotal, activity: activities.length };
}
