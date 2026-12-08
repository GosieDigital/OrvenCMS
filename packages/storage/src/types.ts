import { ValidationError } from '@orven/core';

export interface StoredObjectInfo {
  key: string;
  size: number;
  contentType: string;
}

export interface StoredObject extends StoredObjectInfo {
  data: Uint8Array;
}

/**
 * Storage adapter contract. Every adapter must pass the conformance suite in
 * @orven/testing (`describeStorageConformance`).
 *
 * 0.0.1 works with in-memory buffers; streaming APIs are planned together with
 * the media upload endpoint.
 */
export interface StorageAdapter {
  readonly kind: string;
  put(key: string, data: Uint8Array, options: { contentType: string }): Promise<StoredObjectInfo>;
  /** Returns `null` when the object does not exist. */
  get(key: string): Promise<StoredObject | null>;
  /** Idempotent: deleting a missing object succeeds. */
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_KEY_LENGTH = 512;

/**
 * Keys are relative, slash-separated paths made of safe characters
 * (e.g. `org/0190.../dish/cover.webp`). Rejects traversal (`..`), absolute
 * paths, empty segments and hidden files so keys are portable across adapters.
 */
export function assertValidKey(key: string): void {
  const segments = key.split('/');
  const valid =
    key.length > 0 &&
    key.length <= MAX_KEY_LENGTH &&
    segments.every(
      (segment) => SEGMENT.test(segment) && segment !== '..' && !segment.endsWith('.meta.json'),
    );
  if (!valid) {
    throw new ValidationError(`Invalid storage key "${key}"`, [
      { path: ['key'], message: 'Use relative paths of letters, digits, ".", "_" and "-"' },
    ]);
  }
}
