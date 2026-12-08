# @orven/storage

Binary object storage behind one small port, `StorageAdapter` (`put`, `get`, `delete`, `exists`),
with two adapters:

- `createLocalStorage({ rootDir })` stores files on the local filesystem. Writes are atomic
  (temp file + rename), and the content type is kept in a `.meta.json` sidecar.
- `createS3Storage({ endpoint, bucket, region, accessKeyId, secretAccessKey, forcePathStyle?, prefix? })`
  works with any S3-compatible service (AWS S3, MinIO, Cloudflare R2, Hetzner, ...). It signs requests
  with SigV4 through `aws4fetch`, and needs no AWS SDK.

Keys are validated by `assertValidKey`: relative `/`-separated segments of `[A-Za-z0-9._-]`, with no
`..` and no reserved `.meta.json` suffix. That prevents path traversal in the local adapter.

Both adapters pass the same conformance suite (`describeStorageConformance` from `@orven/testing`).
The local adapter runs in `tests/conformance`. The S3 run is skipped unless `ORVEN_TEST_S3_ENDPOINT` is
set; see `infrastructure/development/README.md` for running it against MinIO.

**Status:** the adapters are implemented and tested. They are not wired into the server yet: there is
no media upload endpoint (see `docs/roadmap.md`).
