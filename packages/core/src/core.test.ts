import { describe, expect, it, vi } from 'vitest';
import { createNoopLogger } from '@orven/logger';
import {
  ConfigurationError,
  NotFoundError,
  brandScope,
  createEventBus,
  createRuntime,
  generateId,
  isUuid,
  locationScope,
  organizationScope,
  scopeContains,
  sortModules,
  toValidationIssues,
  type OrvenModule,
} from './index.js';

const logger = createNoopLogger();

describe('errors', () => {
  it('exposes stable codes and details', () => {
    const error = new NotFoundError('Dish', 'abc');
    expect(error.code).toBe('not_found');
    expect(error.name).toBe('NotFoundError');
    expect(error.details).toEqual({ resource: 'Dish', id: 'abc' });
  });

  it('converts schema issues to validation issues', () => {
    expect(toValidationIssues([{ path: ['a', 0, Symbol.for('s')], message: 'bad' }])).toEqual([
      { path: ['a', 0, 'Symbol(s)'], message: 'bad' },
    ]);
  });
});

describe('tenancy scopes', () => {
  const org = organizationScope('o1');
  const brand = brandScope('o1', 'b1');
  const location = locationScope('o1', 'b1', 'l1');

  it('organization scope contains everything inside the organization', () => {
    expect(scopeContains(org, brand)).toBe(true);
    expect(scopeContains(org, location)).toBe(true);
    expect(scopeContains(org, organizationScope('o2'))).toBe(false);
  });

  it('brand scope contains only its own locations', () => {
    expect(scopeContains(brand, location)).toBe(true);
    expect(scopeContains(brand, locationScope('o1', 'b2', 'l2'))).toBe(false);
    expect(scopeContains(brand, org)).toBe(false);
  });

  it('location scope contains only itself', () => {
    expect(scopeContains(location, location)).toBe(true);
    expect(scopeContains(location, brand)).toBe(false);
  });

  it('never crosses organizations even with equal child ids', () => {
    expect(scopeContains(brand, brandScope('o2', 'b1'))).toBe(false);
  });
});

describe('generateId', () => {
  it('generates time-ordered UUIDv7 values', () => {
    const first = generateId(1_000);
    const second = generateId(2_000);
    expect(isUuid(first)).toBe(true);
    expect(first[14]).toBe('7');
    expect(first < second).toBe(true);
  });

  it('is strictly monotonic within the same millisecond', () => {
    const ids = Array.from({ length: 5000 }, () => generateId(5_000_000));
    expect([...ids].sort()).toEqual(ids);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every(isUuid)).toBe(true);
  });
});

describe('event bus', () => {
  it('delivers events and isolates subscriber failures', async () => {
    const bus = createEventBus<{ 'dish.created': { id: string } }>({ logger });
    const received: string[] = [];
    bus.on('dish.created', () => {
      throw new Error('boom');
    });
    const off = bus.on('dish.created', ({ id }) => {
      received.push(id);
    });
    const result = await bus.emit('dish.created', { id: 'd1' });
    expect(received).toEqual(['d1']);
    expect(result.delivered).toBe(1);
    expect(result.failures).toHaveLength(1);
    off();
    expect(bus.listenerCount('dish.created')).toBe(1);
  });
});

describe('runtime', () => {
  it('starts modules in dependency order and stops in reverse', async () => {
    const calls: string[] = [];
    const module = (name: string, dependsOn: string[] = []): OrvenModule => ({
      name,
      dependsOn,
      start: () => {
        calls.push(`start:${name}`);
      },
      stop: () => {
        calls.push(`stop:${name}`);
      },
    });
    const runtime = createRuntime({
      logger,
      modules: [module('http', ['database']), module('database')],
    });
    expect(runtime.moduleOrder).toEqual(['database', 'http']);
    await runtime.start();
    expect(runtime.state).toBe('running');
    await runtime.stop();
    expect(calls).toEqual(['start:database', 'start:http', 'stop:http', 'stop:database']);
  });

  it('rolls back started modules when a module fails to start', async () => {
    const stop = vi.fn();
    const runtime = createRuntime({
      logger,
      modules: [
        { name: 'database', stop },
        {
          name: 'http',
          dependsOn: ['database'],
          start: () => {
            throw new Error('port in use');
          },
        },
      ],
    });
    await expect(runtime.start()).rejects.toThrow('port in use');
    expect(stop).toHaveBeenCalledOnce();
    expect(runtime.state).toBe('failed');
  });

  it('rejects unknown and circular dependencies', () => {
    expect(() => sortModules([{ name: 'a', dependsOn: ['missing'] }])).toThrow(ConfigurationError);
    expect(() =>
      sortModules([
        { name: 'a', dependsOn: ['b'] },
        { name: 'b', dependsOn: ['a'] },
      ]),
    ).toThrow(/Circular/);
  });
});
