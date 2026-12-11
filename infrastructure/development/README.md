# Development infrastructure

`docker-compose.yml` starts the backing services for local development:

| Service    | Port             | Credentials       |
| ---------- | ---------------- | ----------------- |
| PostgreSQL | `127.0.0.1:5432` | `orven` / `orven` |

```bash
pnpm infra:up                     # PostgreSQL
pnpm infra:down
```

The image is pinned by tag and sha256 digest (OPS-01, ADR 0016). The compose file used to have an
optional MinIO service under an `s3` profile; it referenced the unpinned `minio/minio:latest` tag,
whose availability on Docker Hub could not be verified, so it was removed.

Ports are bound to `127.0.0.1` only. These credentials are for local development
and must never be used in any shared or production environment.

To run the S3 storage conformance tests, point them at any S3-compatible endpoint you run yourself
(an S3-compatible server on your machine, or a test bucket at a provider), create a bucket (for
example `orven-test`) and export its endpoint and credentials, for example:

```bash
export ORVEN_TEST_S3_ENDPOINT=http://localhost:9000
export ORVEN_TEST_S3_BUCKET=orven-test
export ORVEN_TEST_S3_ACCESS_KEY_ID=<access key>
export ORVEN_TEST_S3_SECRET_ACCESS_KEY=<secret key>
```
