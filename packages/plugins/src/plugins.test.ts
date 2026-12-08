import { describe, expect, it } from 'vitest';
import {
  ConfigurationError,
  ForbiddenError,
  ValidationError,
  createEventBus,
  createRuntime,
} from '@orven/core';
import { createNoopLogger } from '@orven/logger';
import { createPluginModules, definePlugin, type OrvenPlugin } from './index.js';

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
