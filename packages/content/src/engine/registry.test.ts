import { ConfigurationError, ValidationError } from '@orven/core';
import { describe, expect, it } from 'vitest';
import { coreContentModule } from '../library/core-module.js';
import { createSchemaRegistry, type BlockInstance } from './registry.js';

const MEDIA_ID = '01890a5d-ac96-774b-bcce-b302099a8057';

function registry() {
  return createSchemaRegistry().use(coreContentModule).seal();
}

const block = (
  type: string,
  data: Record<string, unknown>,
  extra: Partial<BlockInstance> = {},
) => ({
  id: `${type}-${Math.random().toString(36).slice(2, 8)}`,
  type,
  version: 1,
  data,
  ...extra,
});

const paragraph = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', children: [{ text }] }],
});

describe('schema registry', () => {
  it('seals the core library and describes it as JSON', () => {
    const sealed = registry();
    const description = sealed.describe();
    expect(description.contentTypes.map((type) => type.name)).toEqual(
      expect.arrayContaining(['page', 'blogPost', 'event', 'siteSettings']),
    );
    expect(description.blocks.map((definition) => definition.type)).toContain('hero');
    expect(description.fieldTypes.map((type) => type.type)).toEqual(
      expect.arrayContaining(['text', 'richText', 'dynamicZone', 'relationship', 'component']),
    );
    // Serializable: no functions (block migrations are stripped).
    expect(() => JSON.parse(JSON.stringify(description)) as unknown).not.toThrow();
    expect(JSON.stringify(description)).not.toContain('migrations');
  });

  it('cannot be changed after sealing', () => {
    const builder = createSchemaRegistry().use(coreContentModule);
    builder.seal();
    expect(() => builder.registerBlock({ type: 'late', label: 'Late', fields: [] })).toThrow(
      ConfigurationError,
    );
  });

  it('rejects duplicate definitions, unknown field types and unknown references', () => {
    expect(() => createSchemaRegistry().use(coreContentModule).use(coreContentModule)).toThrow(
      ConfigurationError,
    );
    const unknownType = createSchemaRegistry().registerContentType({
      name: 'broken',
      label: 'Broken',
      fields: [{ name: 'x', type: 'colour' }],
    });
    expect(() => unknownType.seal()).toThrow(ConfigurationError);
    const unknownBlock = createSchemaRegistry().registerContentType({
      name: 'broken',
      label: 'Broken',
      fields: [{ name: 'layout', type: 'dynamicZone', blocks: ['does-not-exist'] }],
    });
    expect(() => unknownBlock.seal()).toThrow(/Unknown block/);
  });

  it('rejects invalid field options strictly', () => {
    const builder = createSchemaRegistry().registerContentType({
      name: 'broken',
      label: 'Broken',
      fields: [{ name: 'title', type: 'text', maxLenght: 10 }],
    });
    expect(() => builder.seal()).toThrow(ConfigurationError);
  });

  it('detects component cycles and excessive nesting', () => {
    const cyclic = createSchemaRegistry()
      .registerComponent({
        name: 'a',
        label: 'A',
        fields: [{ name: 'b', type: 'component', component: 'b' }],
      })
      .registerComponent({
        name: 'b',
        label: 'B',
        fields: [{ name: 'a', type: 'component', component: 'a' }],
      });
    expect(() => cyclic.seal()).toThrow(ConfigurationError);
    try {
      cyclic.seal();
    } catch {
      // sealing twice is itself an error; covered above
    }

    const deep = createSchemaRegistry();
    for (let level = 1; level <= 6; level += 1) {
      deep.registerComponent({
        name: `level-${String(level)}`,
        label: `Level ${String(level)}`,
        fields:
          level === 6
            ? [{ name: 'text', type: 'text' }]
            : [{ name: 'child', type: 'component', component: `level-${String(level + 1)}` }],
      });
    }
    expect(() => deep.seal()).toThrow(/nest at most/);
  });

  it('allows dynamic zones only at the top level of content types', () => {
    const nested = createSchemaRegistry()
      .registerBlock({ type: 'leaf', label: 'Leaf', fields: [{ name: 'text', type: 'text' }] })
      .registerBlock({
        type: 'container',
        label: 'Container',
        fields: [{ name: 'inner', type: 'dynamicZone' }],
      });
    expect(() => nested.seal()).toThrow(ConfigurationError);
  });

  it('rejects conditions on unknown sibling fields', () => {
    const builder = createSchemaRegistry().registerContentType({
      name: 'broken',
      label: 'Broken',
      fields: [{ name: 'a', type: 'text', condition: { field: 'missing', isSet: true } }],
    });
    expect(() => builder.seal()).toThrow(/unknown sibling/);
  });
});

describe('entry validation', () => {
  const sealed = registry();

  it('accepts a valid page and normalizes the stored data', () => {
    const result = sealed.validateEntry(
      'page',
      {
        layout: [
          block('hero', { heading: 'Welcome', image: { id: MEDIA_ID } }),
          block('rich-text', { body: paragraph('Hello') }),
        ],
        seo: { metaTitle: 'Welcome' },
      },
      { mode: 'publish', template: 'landing' },
    );
    expect(result.issues).toEqual([]);
    expect(result.references).toEqual([
      expect.objectContaining({
        target: 'media',
        id: MEDIA_ID,
        path: ['data', 'layout', 0, 'data', 'image'],
      }),
    ]);
    expect(result.blockTypes).toEqual(['hero', 'rich-text']);
  });

  it('rejects unknown blocks, unknown fields and duplicate block ids', () => {
    const duplicate = block('rich-text', { body: paragraph('x') });
    const result = sealed.validateEntry(
      'page',
      {
        layout: [
          block('marquee', {}),
          duplicate,
          { ...duplicate },
          block('hero', { heading: 'x', colour: 'red' }),
        ],
        unexpected: true,
      },
      { mode: 'draft', template: 'standard' },
    );
    const messages = result.issues.map((issue) => issue.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        'Unknown block type "marquee"',
        expect.stringMatching(/Duplicate block id/),
        'Unknown field',
      ]),
    );
    expect(result.issues.some((issue) => issue.path.join('.') === 'data.unexpected')).toBe(true);
  });

  it('checks required fields only when publishing', () => {
    const data = { layout: [block('hero', {})] };
    expect(
      sealed.validateEntry('page', data, { mode: 'draft', template: 'landing' }).issues,
    ).toEqual([]);
    const published = sealed.validateEntry('page', data, { mode: 'publish', template: 'landing' });
    expect(published.issues).toEqual([
      { path: ['data', 'layout', 0, 'data', 'heading'], message: 'Required' },
    ]);
  });

  it('enforces template rules (required, unique and first blocks)', () => {
    const issues = sealed.validateEntry(
      'page',
      { layout: [block('rich-text', { body: paragraph('x') })] },
      { mode: 'publish', template: 'landing' },
    ).issues;
    expect(issues.map((issue) => issue.message)).toEqual(
      expect.arrayContaining([
        'The "landing" template requires a "hero" block',
        'The first block must be one of: hero',
      ]),
    );
    const twoHeroes = sealed.validateEntry(
      'page',
      { layout: [block('hero', { heading: 'a' }), block('hero', { heading: 'b' })] },
      { mode: 'draft', template: 'landing' },
    ).issues;
    expect(twoHeroes.map((issue) => issue.message)).toContain('Block "hero" may appear only once');
    expect(
      sealed.validateEntry('page', { layout: [] }, { mode: 'draft', template: 'unknown' }).issues[0]
        ?.message,
    ).toMatch(/not available/);
  });

  it('ignores hidden blocks for required-block rules and delivery', () => {
    const data = { layout: [block('hero', { heading: 'Hidden' }, { hidden: true })] };
    const issues = sealed.validateEntry('page', data, {
      mode: 'publish',
      template: 'landing',
    }).issues;
    expect(issues.map((issue) => issue.message)).toContain(
      'The "landing" template requires a "hero" block',
    );
    expect(sealed.migrateForDelivery('page', data as never).data.layout).toEqual([]);
  });

  it('upgrades old block versions with registered migrations', () => {
    const result = sealed.validateEntry(
      'page',
      { layout: [block('hero', { heading: 'Old', text: 'Moved' })] },
      { mode: 'draft', template: 'standard' },
    );
    expect(result.issues).toEqual([]);
    const hero = (result.data.layout as unknown as BlockInstance[])[0];
    expect(hero).toMatchObject({ version: 2, data: { heading: 'Old', subheading: 'Moved' } });
    const future = sealed.validateEntry(
      'page',
      { layout: [block('hero', { heading: 'x' }, { version: 9 })] },
      { mode: 'draft', template: 'standard' },
    );
    expect(future.issues[0]?.message).toMatch(/newer than the registered version/);
  });

  it('drops blocks of removed types at delivery instead of failing', () => {
    const delivered = sealed.migrateForDelivery('page', {
      layout: [
        { id: 'a', type: 'retired-block', version: 1, data: {} },
        { id: 'b', type: 'hero', version: 1, data: { heading: 'Hi' } },
      ],
    });
    expect(delivered.unavailableBlocks).toEqual([
      { zone: 'layout', id: 'a', type: 'retired-block' },
    ]);
    expect(delivered.data.layout).toEqual([
      { id: 'b', type: 'hero', version: 2, data: { heading: 'Hi' } },
    ]);
  });

  it('rejects executable or unsafe content', () => {
    const issues = sealed.validateEntry(
      'page',
      {
        layout: [
          block('hero', {
            heading: 'x',
            action: { label: 'Click', url: 'javascript:alert(1)' },
          }),
          block('rich-text', {
            body: {
              type: 'doc',
              content: [{ type: 'paragraph', children: [{ text: 'x', html: '<script>' }] }],
            },
          }),
        ],
      },
      { mode: 'draft', template: 'standard' },
    ).issues;
    expect(issues.length).toBeGreaterThanOrEqual(2);
    expect(issues.some((issue) => issue.path.includes('url'))).toBe(true);
  });

  it('enforces size, count and depth limits', () => {
    const big = 'x'.repeat(600 * 1024);
    expect(
      sealed.validateEntry(
        'page',
        { layout: [block('hero', { heading: big })] },
        { mode: 'draft', template: 'standard' },
      ).issues[0]?.message,
    ).toMatch(/exceeds/);
    const many = Array.from({ length: 60 }, () => block('rich-text', { body: paragraph('x') }));
    expect(
      sealed.validateEntry('page', { layout: many }, { mode: 'draft', template: 'standard' })
        .issues[0]?.message,
    ).toMatch(/At most 50 blocks/);
    expect(
      sealed.validateEntry(
        'page',
        { layout: [{ id: 'bad id!', type: 'hero', version: 1, data: {} }] },
        {
          mode: 'draft',
          template: 'standard',
        },
      ).issues.length,
    ).toBeGreaterThan(0);
  });

  it('evaluates field conditions for required checks', () => {
    const conditional = createSchemaRegistry()
      .registerContentType({
        name: 'offer',
        label: 'Offer',
        fields: [
          { name: 'kind', type: 'select', options: ['simple', 'linked'] },
          {
            name: 'link',
            type: 'url',
            required: true,
            condition: { field: 'kind', equals: 'linked' },
          },
        ],
      })
      .seal();
    expect(
      conditional.validateEntry('offer', { kind: 'simple' }, { mode: 'publish' }).issues,
    ).toEqual([]);
    expect(
      conditional.validateEntry('offer', { kind: 'linked' }, { mode: 'publish' }).issues,
    ).toEqual([{ path: ['data', 'link'], message: 'Required' }]);
  });

  it('throws ValidationError from assertValidEntry', () => {
    expect(() =>
      sealed.assertValidEntry('page', { layout: 'nope' }, { mode: 'draft', template: 'standard' }),
    ).toThrow(ValidationError);
  });

  it('creates defaults from the template', () => {
    const defaults = sealed.createDefaults('page', 'landing');
    const layout = defaults.layout as unknown as BlockInstance[];
    expect(layout.map((instance) => instance.type)).toEqual(['hero', 'call-to-action']);
    expect(new Set(layout.map((instance) => instance.id)).size).toBe(2);
  });
});
