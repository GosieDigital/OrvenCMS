# Development infrastructure

`docker-compose.yml` starts the backing services for local development:

| Service    | Port                  | Credentials                 | Profile   |
| ---------- | --------------------- | --------------------------- | --------- |
| PostgreSQL | `127.0.0.1:5432`      | `orven` / `orven`           | (default) |
| MinIO (S3) | `127.0.0.1:9000/9001` | `orven` / `orven-local-dev` | `s3`      |

```bash
pnpm infra:up                     # PostgreSQL
docker compose -f infrastructure/development/docker-compose.yml --profile s3 up -d
pnpm infra:down
```

Ports are bound to `127.0.0.1` only. These credentials are for local development
and must never be used in any shared or production environment.

To run the S3 storage conformance tests against MinIO, create a bucket (for example
`orven-test` in the console at http://localhost:9001) and export:

```bash
export ORVEN_TEST_S3_ENDPOINT=http://localhost:9000
export ORVEN_TEST_S3_BUCKET=orven-test
export ORVEN_TEST_S3_ACCESS_KEY_ID=orven
export ORVEN_TEST_S3_SECRET_ACCESS_KEY=orven-local-dev
```
