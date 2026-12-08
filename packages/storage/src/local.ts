import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { OrvenError } from '@orven/core';
import { assertValidKey, type StorageAdapter } from './types.js';

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

export interface LocalStorageOptions {
  /** Directory that holds all objects. Created on first write. */
  rootDir: string;
}

/**
 * Stores objects as files below `rootDir`; the content type lives in a
 * `<file>.meta.json` sidecar. Writes are atomic (temp file + rename).
 */
export function createLocalStorage(options: LocalStorageOptions): StorageAdapter {
  const root = resolve(options.rootDir);

  const pathFor = (key: string): string => {
    assertValidKey(key);
    const path = resolve(root, key);
    // Defence in depth: the key validation already forbids traversal.
    if (!path.startsWith(root + sep)) {
      throw new OrvenError('internal', 'Resolved storage path escapes the storage root');
    }
    return path;
  };

  const atomicWrite = async (path: string, data: Uint8Array | string): Promise<void> => {
    const temp = `${path}.${randomUUID()}.tmp`;
    await writeFile(temp, data);
    await rename(temp, path);
  };

  return {
    kind: 'local',
    async put(key, data, { contentType }) {
      const path = pathFor(key);
      await mkdir(dirname(path), { recursive: true });
      await atomicWrite(path, data);
      await atomicWrite(`${path}.meta.json`, JSON.stringify({ contentType }));
      return { key, size: data.byteLength, contentType };
    },
    async get(key) {
      const path = pathFor(key);
      try {
        const [data, meta] = await Promise.all([
          readFile(path),
          readFile(`${path}.meta.json`, 'utf8'),
        ]);
        const { contentType } = JSON.parse(meta) as { contentType: string };
        return { key, data: new Uint8Array(data), size: data.byteLength, contentType };
      } catch (error) {
        if (isNotFound(error)) return null;
        throw error;
      }
    },
    async delete(key) {
      const path = pathFor(key);
      await rm(path, { force: true });
      await rm(`${path}.meta.json`, { force: true });
    },
    async exists(key) {
      try {
        return (await stat(pathFor(key))).isFile();
      } catch (error) {
        if (isNotFound(error)) return false;
        throw error;
      }
    },
  };
}
