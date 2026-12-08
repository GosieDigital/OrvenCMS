import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalStorage, createS3Storage } from '@orven/storage';
import { describeStorageConformance } from '@orven/testing';
import { describe, it } from 'vitest';

describeStorageConformance('local filesystem', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'orven-conformance-'));
  return {
    adapter: createLocalStorage({ rootDir }),
    cleanup: () => rm(rootDir, { recursive: true, force: true }),
  };
});

/**
 * The S3 suite runs when an S3-compatible endpoint is configured, e.g. MinIO from
 * `docker compose --profile s3 up` with ORVEN_TEST_S3_ENDPOINT=http://localhost:9000.
 */
const s3 = {
  endpoint: process.env.ORVEN_TEST_S3_ENDPOINT,
  bucket: process.env.ORVEN_TEST_S3_BUCKET ?? 'orven-test',
  accessKeyId: process.env.ORVEN_TEST_S3_ACCESS_KEY_ID ?? 'orven',
  secretAccessKey: process.env.ORVEN_TEST_S3_SECRET_ACCESS_KEY ?? 'orven-local-dev',
};

if (s3.endpoint) {
  const endpoint = s3.endpoint;
  describeStorageConformance('S3-compatible', () =>
    Promise.resolve({
      adapter: createS3Storage({ ...s3, endpoint, region: 'us-east-1', forcePathStyle: true }),
    }),
  );
} else {
  describe('StorageAdapter conformance: S3-compatible', () => {
    it.skip('requires ORVEN_TEST_S3_ENDPOINT', () => undefined);
  });
}
