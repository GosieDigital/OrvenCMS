import type { StorageAdapter } from '@orven/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

interface ConformanceTarget {
  adapter: StorageAdapter;
  cleanup?: () => Promise<void>;
}

/**
 * Behavioural contract every StorageAdapter must satisfy. Register it in a
 * test file with a factory for the adapter under test.
 */
export function describeStorageConformance(
  name: string,
  factory: () => Promise<ConformanceTarget>,
): void {
  describe(`StorageAdapter conformance: ${name}`, () => {
    let target: ConformanceTarget;
    const prefix = `conformance-${Date.now().toString(36)}`;
    const bytes = (text: string) => new TextEncoder().encode(text);

    beforeAll(async () => {
      target = await factory();
    });
    afterAll(async () => {
      await target.cleanup?.();
    });

    it('stores and reads back data with its content type', async () => {
      const key = `${prefix}/menu/cover.json`;
      const info = await target.adapter.put(key, bytes('{"a":1}'), {
        contentType: 'application/json',
      });
      expect(info).toEqual({ key, size: 7, contentType: 'application/json' });
      const object = await target.adapter.get(key);
      expect(object?.contentType).toBe('application/json');
      expect(new TextDecoder().decode(object?.data)).toBe('{"a":1}');
    });

    it('overwrites existing objects', async () => {
      const key = `${prefix}/overwrite.txt`;
      await target.adapter.put(key, bytes('one'), { contentType: 'text/plain' });
      await target.adapter.put(key, bytes('two!'), { contentType: 'text/markdown' });
      const object = await target.adapter.get(key);
      expect(object).toMatchObject({ size: 4, contentType: 'text/markdown' });
    });

    it('reports missing objects as null / false', async () => {
      expect(await target.adapter.get(`${prefix}/missing.bin`)).toBeNull();
      expect(await target.adapter.exists(`${prefix}/missing.bin`)).toBe(false);
    });

    it('deletes objects idempotently', async () => {
      const key = `${prefix}/delete-me.txt`;
      await target.adapter.put(key, bytes('x'), { contentType: 'text/plain' });
      expect(await target.adapter.exists(key)).toBe(true);
      await target.adapter.delete(key);
      await target.adapter.delete(key);
      expect(await target.adapter.exists(key)).toBe(false);
    });

    it('rejects unsafe keys', async () => {
      await expect(
        target.adapter.put('../escape.txt', bytes('x'), { contentType: 'text/plain' }),
      ).rejects.toThrow(/Invalid storage key/);
      await expect(target.adapter.get('/etc/passwd')).rejects.toThrow(/Invalid storage key/);
    });
  });
}
