import type { BlockInstanceDto, ContentSchemaDto } from '@orven/sdk';
import { describe, expect, it } from 'vitest';
import {
  allowedBlocks,
  blockAvailability,
  blockSearchMatches,
  blockSummary,
  conditionHolds,
  createBlockInstance,
  describeIssuePath,
  duplicateBlockInstance,
  groupByCategory,
  maxBlocksFor,
  editableFields,
  fieldHint,
  insertItem,
  mediaScopeChoices,
  withReadOnlyDefaults,
  mediaScopeLabel,
  moveItem,
  nodeKind,
  nodeText,
  selectOptions,
  templatesFor,
  withNodeKind,
  withNodeText,
} from './content';

const block = (type: string, category: string, extra: Record<string, unknown> = {}) => ({
  type,
  label: type.charAt(0).toUpperCase() + type.slice(1),
  description: `${type} block`,
  icon: 'square',
  category,
  version: 1,
  config: {},
  source: 'core',
  fields: [
    { name: 'heading', type: 'text', label: 'Heading' },
    { name: 'style', type: 'select', options: ['a', 'b'], defaultValue: 'a' },
  ],
  ...extra,
});

const template = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  label: name,
  description: '',
  icon: 'layout',
  zone: 'layout',
  contentTypes: [] as string[],
  requiredBlocks: [] as string[],
  defaultBlocks: [],
  uniqueBlocks: [] as string[],
  minBlocks: 0,
  layout: {},
  source: 'core',
  ...extra,
});

const schema = {
  limits: { defaultMaxBlocks: 50, maxBlocks: 200 },
  fieldTypes: [],
  referenceTargets: [],
  components: [
    {
      name: 'seo',
      label: 'SEO',
      description: '',
      icon: 'search',
      category: 'Meta',
      source: 'core',
      fields: [{ name: 'metaTitle', type: 'text', label: 'Meta title' }],
    },
  ],
  blocks: [
    block('hero', 'Layout'),
    block('text', 'Text'),
    block('dishes', 'Gastronomy', { version: 3, permission: 'content:publish' }),
  ],
  contentTypes: [
    {
      name: 'page',
      label: 'Page',
      description: '',
      icon: 'file',
      kind: 'collection',
      version: 1,
      templates: ['standard'],
      scopes: ['organization'],
      localized: true,
      preview: true,
      source: 'core',
      fields: [
        { name: 'layout', type: 'dynamicZone', label: 'Content' },
        { name: 'seo', type: 'component', component: 'seo', label: 'SEO' },
      ],
    },
  ],
  templates: [
    template('standard', { maxBlocks: 2 }),
    template('landing', { allowedBlocks: ['hero', 'text'], uniqueBlocks: ['hero'] }),
    template('location', { contentTypes: ['page'] }),
    template('other'),
  ],
} as unknown as ContentSchemaDto;

const instance = (type: string, data: Record<string, unknown> = {}): BlockInstanceDto => ({
  id: `${type}-1`,
  type,
  version: 1,
  data: data as BlockInstanceDto['data'],
});

describe('schema helpers', () => {
  it('lists templates of a content type including opt-in templates', () => {
    const page = schema.contentTypes[0]!;
    expect(templatesFor(schema, page).map((entry) => entry.name)).toEqual(['standard', 'location']);
  });

  it('normalizes select options', () => {
    expect(
      selectOptions({ name: 'x', type: 'select', options: ['a', { value: 'b', label: 'B' }] }),
    ).toEqual([
      { value: 'a', label: 'a' },
      { value: 'b', label: 'B' },
    ]);
  });

  it('evaluates field conditions like the server', () => {
    expect(conditionHolds(undefined, {})).toBe(true);
    expect(conditionHolds({ field: 'kind', equals: 'a' }, { kind: 'a' })).toBe(true);
    expect(conditionHolds({ field: 'kind', notEquals: 'a' }, { kind: 'a' })).toBe(false);
    expect(conditionHolds({ field: 'kind', in: ['a', 'b'] }, { kind: 'b' })).toBe(true);
    expect(conditionHolds({ field: 'kind', isSet: true }, { kind: '' })).toBe(false);
  });
});

describe('page builder rules', () => {
  const zone = schema.contentTypes[0]!.fields[0]!;
  const landing = schema.templates[1];
  const standard = schema.templates[0];

  it('restricts blocks to the template and computes limits', () => {
    expect(allowedBlocks(schema, zone, landing).map((entry) => entry.type)).toEqual([
      'hero',
      'text',
    ]);
    expect(allowedBlocks(schema, { ...zone, blocks: ['text'] }, undefined)).toHaveLength(1);
    expect(maxBlocksFor(schema, zone, standard)).toBe(2);
    expect(maxBlocksFor(schema, { ...zone, maxBlocks: 10 }, undefined)).toBe(10);
  });

  it('explains why a block cannot be added', () => {
    const hero = schema.blocks[0]!;
    const dishes = schema.blocks[2]!;
    const can = (permission: string) => permission !== 'content:publish';
    expect(
      blockAvailability(hero, [instance('hero')], { template: landing, maxBlocks: 30, can }),
    ).toEqual({ available: false, reason: 'Already on the page (allowed once)' });
    expect(
      blockAvailability(hero, [instance('text'), instance('text')], {
        template: standard,
        maxBlocks: 2,
        can,
      }).available,
    ).toBe(false);
    expect(
      blockAvailability(dishes, [], { template: undefined, maxBlocks: 50, can }).reason,
    ).toMatch(/content:publish/);
    expect(blockAvailability(hero, [], { template: landing, maxBlocks: 30, can })).toEqual({
      available: true,
    });
  });

  it('creates, duplicates and moves blocks', () => {
    const created = createBlockInstance(schema.blocks[2]!);
    expect(created).toMatchObject({ type: 'dishes', version: 3, data: { style: 'a' } });
    expect(created.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    const copy = duplicateBlockInstance({ ...created, data: { heading: 'Hi' } });
    expect(copy.id).not.toBe(created.id);
    expect(copy.data).toEqual({ heading: 'Hi' });
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveItem(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
  });

  it('inserts blocks at any position, not only at the end', () => {
    expect(insertItem(['a', 'b', 'c'], 0, 'x')).toEqual(['x', 'a', 'b', 'c']);
    expect(insertItem(['a', 'b', 'c'], 1, 'x')).toEqual(['a', 'x', 'b', 'c']);
    expect(insertItem(['a', 'b', 'c'], 3, 'x')).toEqual(['a', 'b', 'c', 'x']);
    expect(insertItem(['a'], 9, 'x')).toEqual(['a', 'x']);
    expect(insertItem(['a'], -2, 'x')).toEqual(['x', 'a']);
    expect(insertItem([], 0, 'x')).toEqual(['x']);
    // Moving across the whole list in both directions.
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c', 'd'], 1, 2)).toEqual(['a', 'c', 'b', 'd']);
  });

  it('offers the organization, brands and their locations as media upload targets', () => {
    const choices = mediaScopeChoices(
      [
        { id: 'b1', name: 'Trattoria' },
        { id: 'b2', name: 'Bistro' },
      ],
      [
        { id: 'l1', name: 'Mitte', brandId: 'b1' },
        { id: 'l2', name: 'Orphan', brandId: 'b9' },
      ],
    );
    expect(choices.map((choice) => [choice.value, choice.label])).toEqual([
      ['organization', 'Whole organization'],
      ['brand:b1', 'Trattoria'],
      ['location:l1', 'Trattoria › Mitte'],
      ['brand:b2', 'Bistro'],
    ]);
    expect(choices[2]?.scope).toEqual({ brandId: 'b1', locationId: 'l1' });
    expect(mediaScopeLabel({ brandId: null, locationId: null })).toBe('Organization');
    expect(mediaScopeLabel({ brandId: 'b1', locationId: null })).toBe('Brand');
    expect(mediaScopeLabel({ brandId: 'b1', locationId: 'l1' })).toBe('Location');
  });

  it('resets read-only fields to their defaults when duplicating a block', () => {
    const schema = {
      components: [
        {
          name: 'stamp',
          fields: [{ name: 'checksum', type: 'text', readOnly: true, defaultValue: 'c0' }],
        },
      ],
    } as never;
    const fields = [
      { name: 'label', type: 'text' },
      { name: 'code', type: 'text', readOnly: true, defaultValue: 'B1' },
      { name: 'legacy', type: 'text', readOnly: true },
      {
        name: 'details',
        type: 'group',
        fields: [{ name: 'origin', type: 'text', readOnly: true, defaultValue: 'IT' }],
      },
      { name: 'stamp', type: 'component', component: 'stamp' },
    ];
    expect(
      withReadOnlyDefaults(
        fields,
        {
          label: 'New',
          code: 'B9',
          legacy: 'x',
          details: { origin: 'FR' },
          stamp: { checksum: 'zz' },
        },
        schema,
      ),
    ).toEqual({ label: 'New', code: 'B1', details: { origin: 'IT' }, stamp: { checksum: 'c0' } });
    const block = { type: 'badge', version: 1, fields } as never;
    const original = { id: 'b-1', type: 'badge', version: 1, data: { label: 'L', code: 'B9' } };
    const copy = duplicateBlockInstance(original, block, schema);
    expect(copy.id).not.toBe('b-1');
    expect(copy.data).toEqual({ label: 'L', code: 'B1' });
    expect(original.data.code).toBe('B9');
  });

  it('describes field flags and skips hidden fields in the editor', () => {
    const fields = [
      { name: 'name', type: 'text', description: 'Shown on menus' },
      { name: 'price', type: 'number', localized: false },
      { name: 'sku', type: 'text', readOnly: true },
      { name: 'note', type: 'text', hidden: true },
    ];
    expect(fields.map((field) => fieldHint(field))).toEqual([
      'Shown on menus',
      'Shared by all languages of this entry.',
      'Read-only.',
      undefined,
    ]);
    expect(editableFields(fields).map((field) => field.name)).toEqual(['name', 'price', 'sku']);
  });

  it('groups and searches blocks for the picker', () => {
    expect(groupByCategory(schema.blocks).map(([category]) => category)).toEqual([
      'Layout',
      'Text',
      'Gastronomy',
    ]);
    expect(blockSearchMatches(schema.blocks[2]!, 'gastro')).toBe(true);
    expect(blockSearchMatches(schema.blocks[2]!, 'hero')).toBe(false);
  });

  it('summarizes blocks and describes issue paths', () => {
    expect(blockSummary(instance('hero', { heading: 'Welcome' }))).toBe('Welcome');
    expect(
      blockSummary(
        instance('text', {
          body: { type: 'doc', content: [{ type: 'paragraph', children: [{ text: 'Hello' }] }] },
        }),
      ),
    ).toBe('Hello');
    const data = { layout: [instance('text'), instance('hero')] } as unknown as Parameters<
      typeof describeIssuePath
    >[3];
    expect(
      describeIssuePath(
        ['layout', 1, 'data', 'heading'],
        schema,
        schema.contentTypes[0]!.fields,
        data,
      ),
    ).toBe('Content › Block 2 (Hero) › Heading');
    expect(
      describeIssuePath(['seo', 'metaTitle'], schema, schema.contentTypes[0]!.fields, data),
    ).toBe('SEO › Meta title');
    expect(describeIssuePath([], schema, [], data)).toBe('Entry');
  });
});

describe('rich text editing', () => {
  const formatted = {
    type: 'paragraph' as const,
    children: [{ text: 'Fresh ', marks: ['bold' as const] }, { text: 'pasta' }],
  };

  it('keeps formatting until the text changes', () => {
    expect(withNodeText(formatted, 'Fresh pasta')).toBe(formatted);
    expect(withNodeText(formatted, 'Fresh bread')).toEqual({
      type: 'paragraph',
      children: [{ text: 'Fresh bread' }],
    });
    expect(withNodeText(formatted, '')).toEqual({ type: 'paragraph', children: [] });
  });

  it('switches node kinds and edits lists line by line', () => {
    const heading = withNodeKind(formatted, 'heading-3');
    expect(heading).toMatchObject({ type: 'heading', level: 3 });
    expect(nodeKind(heading)).toBe('heading-3');
    const list = withNodeText(withNodeKind(formatted, 'bullets'), 'One\nTwo');
    expect(list).toEqual({
      type: 'list',
      ordered: false,
      items: [[{ text: 'One' }], [{ text: 'Two' }]],
    });
    expect(nodeText(list)).toBe('One\nTwo');
    expect(withNodeKind(list, 'paragraph')).toEqual({
      type: 'paragraph',
      children: [{ text: 'One Two' }],
    });
  });
});
