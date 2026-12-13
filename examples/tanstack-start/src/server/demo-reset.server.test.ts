import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ConfigModuleNs from './config.server';

type ConfigModule = typeof ConfigModuleNs;

type Mode = 'demo' | 'connected';
const mode: { current: Mode } = vi.hoisted(() => ({ current: 'connected' }));

vi.mock('./config.server', async (importOriginal) => {
  const actual = await importOriginal<ConfigModule>();
  return {
    ...actual,
    getShowcaseMode: () => mode.current,
    assertDemoMode: () => {
      if (mode.current !== 'demo') throw new actual.WrongModeError('demo');
    },
  };
});

const { resetDemoData } = await import('./demo-reset.server');
const { WrongModeError } = await import('./config.server');

describe('resetDemoData', () => {
  let storage: string;
  let previous: string | undefined;

  beforeEach(() => {
    storage = mkdtempSync(join(tmpdir(), 'orven-reset-'));
    writeFileSync(join(storage, 'keep.txt'), 'must survive');
    previous = process.env.ORVEN_SHOWCASE_STORAGE;
    process.env.ORVEN_SHOWCASE_STORAGE = storage;
  });

  afterEach(() => {
    if (previous === undefined) delete process.env.ORVEN_SHOWCASE_STORAGE;
    else process.env.ORVEN_SHOWCASE_STORAGE = previous;
    rmSync(storage, { recursive: true, force: true });
  });

  it('refuses in connected mode before it deletes anything', async () => {
    mode.current = 'connected';
    await expect(resetDemoData()).rejects.toBeInstanceOf(WrongModeError);
    expect(existsSync(join(storage, 'keep.txt'))).toBe(true);
  });
});
