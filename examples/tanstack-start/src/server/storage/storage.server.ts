import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';

/**
 * Where media bytes live. The UI and services only see this port, so a production deployment
 * can swap the local-disk adapter for S3, R2 or the OrvenCMS storage package without touching
 * either.
 */
export interface MediaStorage {
  readonly name: string;
  put: (key: string, bytes: Uint8Array) => Promise<void>;
  putSync: (key: string, bytes: Uint8Array) => void;
  get: (key: string) => Promise<Uint8Array | null>;
  delete: (key: string) => Promise<void>;
}

const KEY_PATTERN = /^[a-z0-9][a-z0-9/_.-]*$/;

export function assertSafeKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.includes('..') || key.includes('//')) {
    throw new Error(`Invalid storage key: ${key}`);
  }
}

/** Local development adapter: files under data/uploads. Not for multi-instance deployments. */
export function createLocalDiskStorage(root: string): MediaStorage {
  const pathFor = (key: string) => {
    assertSafeKey(key);
    const full = normalize(join(root, key));
    if (!full.startsWith(normalize(root) + sep)) {
      throw new Error(`Storage key escapes the root: ${key}`);
    }
    return full;
  };

  return {
    name: 'local-disk',
    async put(key, bytes) {
      const path = pathFor(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
    },
    putSync(key, bytes) {
      const path = pathFor(key);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, bytes);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(pathFor(key)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
    async delete(key) {
      await rm(pathFor(key), { force: true });
    },
  };
}
