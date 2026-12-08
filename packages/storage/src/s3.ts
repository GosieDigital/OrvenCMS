import { OrvenError } from '@orven/core';
import { AwsClient } from 'aws4fetch';
import { assertValidKey, type StorageAdapter } from './types.js';

export interface S3StorageOptions {
  /** e.g. https://s3.eu-central-1.amazonaws.com, http://localhost:9000 (MinIO), R2 endpoint. */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Path-style URLs (`endpoint/bucket/key`). Required by MinIO; default true. */
  forcePathStyle?: boolean;
  /** Optional key prefix, e.g. "orven/". */
  prefix?: string;
  fetch?: typeof globalThis.fetch;
}

function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/');
}

/**
 * S3-compatible adapter (AWS S3, MinIO, Cloudflare R2, Wasabi, …) using
 * Signature V4 via the dependency-free `aws4fetch` signer.
 */
export function createS3Storage(options: S3StorageOptions): StorageAdapter {
  const client = new AwsClient({
    accessKeyId: options.accessKeyId,
    secretAccessKey: options.secretAccessKey,
    region: options.region,
    service: 's3',
  });
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const endpoint = new URL(options.endpoint);
  const pathStyle = options.forcePathStyle ?? true;
  const prefix = options.prefix ?? '';

  const urlFor = (key: string): string => {
    assertValidKey(key);
    const objectPath = encodeKey(`${prefix}${key}`);
    if (pathStyle) {
      return `${endpoint.origin}/${encodeURIComponent(options.bucket)}/${objectPath}`;
    }
    return `${endpoint.protocol}//${options.bucket}.${endpoint.host}/${objectPath}`;
  };

  const send = async (key: string, init: RequestInit): Promise<Response> => {
    const signed = await client.sign(urlFor(key), init);
    return fetchImpl(signed);
  };

  const fail = (operation: string, key: string, response: Response): never => {
    throw new OrvenError(
      'internal',
      `S3 ${operation} for "${key}" failed with status ${response.status}`,
      {
        details: { status: response.status },
      },
    );
  };

  return {
    kind: 's3',
    async put(key, data, { contentType }) {
      const response = await send(key, {
        method: 'PUT',
        body: data,
        headers: { 'content-type': contentType, 'content-length': String(data.byteLength) },
      });
      if (!response.ok) fail('PUT', key, response);
      return { key, size: data.byteLength, contentType };
    },
    async get(key) {
      const response = await send(key, { method: 'GET' });
      if (response.status === 404) return null;
      if (!response.ok) fail('GET', key, response);
      const data = new Uint8Array(await response.arrayBuffer());
      return {
        key,
        data,
        size: data.byteLength,
        contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      };
    },
    async delete(key) {
      const response = await send(key, { method: 'DELETE' });
      if (!response.ok && response.status !== 404) fail('DELETE', key, response);
    },
    async exists(key) {
      const response = await send(key, { method: 'HEAD' });
      if (response.status === 404) return false;
      if (!response.ok) fail('HEAD', key, response);
      return true;
    },
  };
}
