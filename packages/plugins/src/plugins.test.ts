import { describe, expect, it } from 'vitest';
import {
  ConfigurationError,
  ForbiddenError,
  ValidationError,
  createEventBus,
  createRuntime,
} from '@orven/core';
import { coreContentModule, createSchemaRegistry } from '@orven/content';
import { createNoopLogger } from '@orven/logger';
import { z } from 'zod';
import {
  collectPluginContentModules,
  createPluginModules,
  definePlugin,
  pluginId,
  type OrvenPlugin,
} from './index.js';

interface Events {
  [type: string]: unknown;
  'dish.created': { id: string };
}
const logger = createNoopLogger();

function plugin(
  name: string,
  extra: Partial<Parameters<typeof definePlugin>[0]['manifest']> = {},
  setup: OrvenPlugin<Events>['setup'] = () => undefined,
) {
  return definePlugin<Events>({
    manifest: { name, version: '1.0.0', orven: '^0.0.1', ...extra },
    setup,
  });
}

describe('plugin manifests', () => {
  it('rejects invalid manifests at definition time', () => {
    expect(() => plugin('Bad Name')).toThrow(ValidationError);
    expect(() => plugin('ok', { version: 'one' })).toThrow(ValidationError);
    expect(() => plugin('ok', { orven: 'not a range' })).toThrow(ValidationError);
  });
});

describe('createPluginModules', () => {
  const events = createEventBus<Events>({ logger });
  const host = { orvenVersion: '0.0.1', logger, events };

  it('starts plugins in dependency order and wires capability-gated events', async () => {
    const order: string[] = [];
    const received: string[] = [];
    const base = plugin('base', {}, () => ({
      start: () => {
        order.push('base');
      },
    }));
    const audit = plugin(
      'audit',
      { dependencies: { base: '^1.0.0' }, capabilities: ['events:subscribe'] },
      (context) => {
        context.events.on('dish.created', ({ id }) => {
          received.push(id);
        });
        return {
          start: () => {
            order.push('audit');
          },
        };
      },
    );
    const runtime = createRuntime({ logger, modules: createPluginModules([audit, base], host) });
    await runtime.start();
    await events.emit('dish.created', { id: 'd1' });
    await runtime.stop();
    expect(order).toEqual(['base', 'audit']);
    expect(received).toEqual(['d1']);
  });

  it('enforces declared capabilities', async () => {
    const sneaky = plugin('sneaky', {}, (context) => {
      context.events.on('dish.created', () => undefined);
      return undefined;
    });
    const runtime = createRuntime({ logger, modules: createPluginModules([sneaky], host) });
    await expect(runtime.start()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('rejects incompatible, missing, mismatched and circular dependencies', () => {
    expect(() => createPluginModules([plugin('future', { orven: '^2.0.0' })], host)).toThrow(
      ConfigurationError,
    );
    expect(() => createPluginModules([plugin('a', { dependencies: { b: '*' } })], host)).toThrow(
      /missing plugin/,
    );
    expect(() =>
      createPluginModules([plugin('a', { dependencies: { b: '^2.0.0' } }), plugin('b')], host),
    ).toThrow(/requires "b"/);
    expect(() =>
      createPluginModules(
        [plugin('a', { dependencies: { b: '*' } }), plugin('b', { dependencies: { a: '*' } })],
        host,
      ),
    ).toThrow(/Circular/);
  });
});

describe('extended manifest, configuration and content contributions', () => {
  const events = createEventBus<Events>({ logger });

  it('accepts id, author, license and homepage and validates them', () => {
    const full = plugin('allergen-badges', {
      id: 'com.example.allergen-badges',
      author: { name: 'Example GmbH', email: 'dev@example.com' },
      license: 'Apache-2.0',
      homepage: 'https://example.com/plugins/allergen-badges',
    });
    expect(pluginId(full.manifest)).toBe('com.example.allergen-badges');
    expect(pluginId(plugin('plain').manifest)).toBe('plain');
    expect(() => plugin('x', { id: 'Not Valid' })).toThrow(ValidationError);
    expect(() => plugin('x', { license: 'MIT; rm -rf' })).toThrow(ValidationError);
  });

  it('rejects capabilities that are reserved but not yet available', () => {
    const routes = plugin('routes', { capabilities: ['api:routes'] });
    expect(() => createPluginModules([routes], { orvenVersion: '0.0.1', logger, events })).toThrow(
      /does not provide: api:routes/,
    );
  });

  it('validates plugin configuration before setup', async () => {
    let seen: unknown;
    const configurable = definePlugin<Events, { badgeColor: string }>({
      manifest: { name: 'badges', version: '1.0.0', orven: '^0.0.1' },
      config: z.object({ badgeColor: z.enum(['red', 'green']).default('green') }),
      setup: (context) => {
        seen = context.config.badgeColor;
        return undefined;
      },
    });
    expect(() =>
      createPluginModules([configurable], {
        orvenVersion: '0.0.1',
        logger,
        events,
        config: { badges: { badgeColor: 'purple' } },
      }),
    ).toThrow(ConfigurationError);
    expect(() =>
      createPluginModules([plugin('plain')], {
        orvenVersion: '0.0.1',
        logger,
        events,
        config: { plain: { anything: true } },
      }),
    ).toThrow(/does not accept configuration/);
    const runtime = createRuntime({
      logger,
      modules: createPluginModules([configurable], { orvenVersion: '0.0.1', logger, events }),
    });
    await runtime.start();
    await runtime.stop();
    expect(seen).toBe('green');
  });

  it('contributes blocks to the central registry only with the content:schema capability', () => {
    const content = {
      name: 'allergen-badges',
      register: (registry: Parameters<typeof coreContentModule.register>[0]) => {
        registry.registerBlock({
          type: 'allergen-badges',
          label: 'Allergen badges',
          fields: [{ name: 'heading', type: 'text', label: 'Heading', maxLength: 80 }],
        });
      },
    };
    expect(() =>
      definePlugin({
        manifest: { name: 'no-capability', version: '1.0.0', orven: '^0.0.1' },
        content,
        setup: () => undefined,
      }),
    ).toThrow(ForbiddenError);
    const badges = definePlugin({
      manifest: {
        name: 'allergen-badges',
        version: '1.0.0',
        orven: '^0.0.1',
        capabilities: ['content:schema'],
      },
      content,
      setup: () => undefined,
    });
    const registry = createSchemaRegistry();
    registry.use(coreContentModule);
    for (const module of collectPluginContentModules([badges, plugin('plain')])) {
      registry.use(module);
    }
    const sealed = registry.seal();
    expect(sealed.getBlock('allergen-badges')?.label).toBe('Allergen badges');
  });
});
