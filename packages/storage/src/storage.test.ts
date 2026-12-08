import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OrvenError, ValidationError } from '@orven/core';
import { assertValidKey, createLocalStorage, createS3Storage } from './index.js';

describe('assertValidKey', () => {
  it.each(['a.txt', 'org/123/dish/cover.webp', 'a_b-c.d'])('accepts %s', (key) => {
    expect(() => {
      assertValidKey(key);
    }).not.toThrow();
  });
  it.each(['', '/abs', '../etc/passwd', 'a/../b', 'a//b', '.hidden', 'a\\b', 'x.meta.json'])(
    'rejects %s',
    (key) => {
      expect(() => {
        assertValidKey(key);
      }).toThrow(ValidationError);
    },
  );
});

describe('local storage', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'orven-storage-'));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('leaves no temporary files behind', async () => {
    const storage = createLocalStorage({ rootDir: root });
    await storage.put('a/b.txt', new TextEncoder().encode('x'), { contentType: 'text/plain' });
    expect((await readdir(join(root, 'a'))).sort()).toEqual(['b.txt', 'b.txt.meta.json']);
  });
});

describe('S3 storage', () => {
  it('signs path-style requests and maps responses', async () => {
    const requests: Request[] = [];
    const storage = createS3Storage({
      endpoint: 'http://localhost:9000',
      bucket: 'media',
      region: 'us-east-1',
      accessKeyId: 'AKIA',
      secretAccessKey: 'secret',
      prefix: 'orven/',
      fetch: (input) => {
        const request = input as Request;
        requests.push(request);
        if (request.method === 'GET') return Promise.resolve(new Response(null, { status: 404 }));
        return Promise.resolve(new Response(null, { status: 200 }));
      },
    });
    await storage.put('dish/a.png', new Uint8Array([1, 2]), { contentType: 'image/png' });
    expect(await storage.get('dish/missing.png')).toBeNull();
    const [put] = requests;
    expect(put?.url).toBe('http://localhost:9000/media/orven/dish/a.png');
    expect(put?.headers.get('authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIA\//);
    expect(put?.headers.get('content-type')).toBe('image/png');
  });

  it('surfaces S3 failures as internal errors', async () => {
    const storage = createS3Storage({
      endpoint: 'https://s3.example.com',
      bucket: 'media',
      region: 'eu-central-1',
      accessKeyId: 'AKIA',
      secretAccessKey: 'secret',
      forcePathStyle: false,
      fetch: () => Promise.resolve(new Response('denied', { status: 403 })),
    });
    await expect(storage.exists('x')).rejects.toBeInstanceOf(OrvenError);
  });
});
