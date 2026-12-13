# Docker deployment

OrvenCMS ships as one container image: the server (REST API, `/health`, `/media`) plus the built
admin SPA, served under `/admin`. PostgreSQL 16 runs next to it. The compose template in
[`templates/self-hosted`](../../templates/self-hosted) wires everything up. For the first-run
wizard and roles, see [Self-hosted installation and setup](self-hosted-setup.md). The reasons
behind the design are in [ADR 0012](../architecture/decisions/0012-container-image-and-migrations.md).

## Build the image

**No official OrvenCMS image is published to any container registry**, and no registry namespace
(such as `orvencms/…` on Docker Hub) belongs to this project. Do not pull an image that claims to be
OrvenCMS; build it from a checkout of the official repository at the release you want to run
([ADR 0016](../architecture/decisions/0016-container-supply-chain-and-docker-ci.md)).

From the repository root:

```bash
git checkout <release tag>          # the version you want to run
docker build -f infrastructure/docker/Dockerfile -t orven-server:local .
```

The compose template builds the same image itself (`docker compose build`), with
`pull_policy: build`, so Compose never tries to pull it from a registry.

BuildKit is required (the default since Docker 23). The build installs from the lockfile, builds
`@orven/server` and `@orven/admin`, and keeps only production dependencies. Building behind a
TLS-intercepting proxy is covered in [Docker for development](../development/docker-development.md).

What the image contains:

| Item             | Value                                                                     |
| ---------------- | ------------------------------------------------------------------------- |
| Base             | `node:22.23.5-alpine3.25`, pinned by sha256 digest in the Dockerfile      |
| User             | `node` (uid/gid 1000). Application files are owned by root and read-only. |
| Workdir          | `/app` (`dist/`, production `node_modules/`, `admin/`)                    |
| Command          | `node dist/main.js` (exec form; node receives `SIGTERM` directly)         |
| Port             | `3000` (`ORVEN_HOST=0.0.0.0`)                                             |
| Media volume     | `/var/lib/orven/media` (owned by `node`)                                  |
| `HEALTHCHECK`    | `GET /health` with `node` (liveness, no curl in the image)                |
| Preset variables | `NODE_ENV=production`, `ORVEN_MEDIA_DIR`, `ORVEN_ADMIN_DIR=/app/admin`    |
| Not in the image | sources, tests, dev dependencies, `.git`, `.env*`, build secrets          |
| Removed          | npm, npx, corepack and yarn from the base image (only `node` is needed)   |

## Run with Docker Compose

```bash
cd templates/self-hosted
cp orven.env.example orven.env
chmod 600 orven.env
# Replace every change-me value (see "Generating secrets" below)
export COMPOSE_ENV_FILES=orven.env     # or pass --env-file orven.env to every command
docker compose build                   # builds orven-server:local from this checkout
docker compose up -d
docker compose ps
```

The stack has three services:

| Service    | Role                                                                                 |
| ---------- | ------------------------------------------------------------------------------------ |
| `postgres` | PostgreSQL 16, named volume `postgres-data`, healthcheck with `pg_isready`           |
| `migrate`  | One-shot job: `node dist/cli/migrate.js up`, then exits                              |
| `orven`    | The server. Starts only after `migrate` exited with code 0. Media in volume `media`. |

The server port is published on `127.0.0.1:3000` by default. Put a TLS-terminating reverse proxy
in front of it (see below). To listen on another address or port, set `ORVEN_PUBLISH_ADDRESS` and
`ORVEN_PUBLISH_PORT` in `orven.env`.

The containers run with a read-only root file system, no Linux capabilities and
`no-new-privileges`. The server can write only to the media volume and a `tmpfs` at `/tmp`.

### Generating secrets

```bash
openssl rand -hex 24                       # POSTGRES_PASSWORD, ORVEN_SETUP_TOKEN
openssl rand -base64 48 | tr -d '\n'       # ORVEN_PREVIEW_SECRET (at least 32 characters)
```

Use only letters and digits for `POSTGRES_PASSWORD` (it is embedded in the `DATABASE_URL`), or
URL-encode it. The example values (`change-me`) are deliberately too short: the server refuses
to start with them.

### Environment variables

`orven.env` is passed to the `orven` container. The compose file sets `ORVEN_DEPLOYMENT_MODE`,
`ORVEN_AUTO_MIGRATE=false`, `DATABASE_URL` and `ORVEN_MEDIA_DIR` itself. Startup fails with a list
of every invalid value, so a mistake never falls back to an insecure default.

| Variable                                        | Required    | Default (image / server)    | Description                                                                                                                |
| ----------------------------------------------- | ----------- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `POSTGRES_PASSWORD`                             | yes         | —                           | Database password (compose only, also used to build `DATABASE_URL`).                                                       |
| `POSTGRES_USER`, `POSTGRES_DB`                  | no          | `orven`, `orven`            | Database role and name (compose only).                                                                                     |
| `ORVEN_DEPLOYMENT_MODE`                         | yes         | set to `self-hosted`        | `self-hosted` or `cloud`. Never guessed.                                                                                   |
| `DATABASE_URL`                                  | yes         | set by compose              | `postgres://user:password@host:5432/db`.                                                                                   |
| `ORVEN_PREVIEW_SECRET`                          | yes         | —                           | HMAC secret for preview links, at least 32 characters.                                                                     |
| `ORVEN_PUBLIC_URL`                              | recommended | —                           | Public base URL, e.g. `https://cms.example.com`. Used for preview and media links.                                         |
| `ORVEN_SETUP_TOKEN`                             | for setup   | —                           | The setup wizard must present it (at least 16 characters). In production, setup refuses to run without it.                 |
| `ORVEN_TRUSTED_PROXIES`                         | no          | empty (none)                | IPs or CIDR ranges of the reverse proxies whose `X-Forwarded-For` is read (ADR 0018). `ORVEN_TRUST_PROXY=true` is refused. |
| `ORVEN_RATE_LIMIT_STORE`                        | no          | `postgres`                  | Sign-in limits counted in PostgreSQL, shared by all replicas (ADR 0019). `memory` is refused in production.                |
| `ORVEN_COOKIE_SECURE`                           | no          | `true` in production        | `Secure` + `__Host-` session cookie. `false` is rejected in production.                                                    |
| `ORVEN_AUTH_MODE`                               | no          | `none` (self-hosted)        | Bearer tokens for API clients: `oidc`, `local` (development only) or `none`.                                               |
| `ORVEN_OIDC_ISSUER`                             | with `oidc` | —                           | OIDC issuer URL. `ORVEN_OIDC_JWKS_URI` and `ORVEN_AUTH_AUDIENCE` (`orven-api`) are optional.                               |
| `ORVEN_CORS_ORIGINS`                            | no          | empty                       | Comma-separated browser origins allowed to call the API.                                                                   |
| `ORVEN_LOG_LEVEL`                               | no          | `info`                      | `trace`, `debug`, `info`, `warn`, `error`, `fatal`.                                                                        |
| `ORVEN_DATABASE_POOL_MAX`                       | no          | `10`                        | Connection pool size.                                                                                                      |
| `ORVEN_DATABASE_CONNECT_TIMEOUT_MS`             | no          | `5000`                      | Give up waiting for a database connection (requests then get 503).                                                         |
| `ORVEN_DATABASE_IDLE_TIMEOUT_MS`                | no          | `30000`                     | Close pooled connections idle this long.                                                                                   |
| `ORVEN_DATABASE_STATEMENT_TIMEOUT_MS`           | no          | `30000`                     | PostgreSQL `statement_timeout`.                                                                                            |
| `ORVEN_DATABASE_LOCK_TIMEOUT_MS`                | no          | `10000`                     | PostgreSQL `lock_timeout`.                                                                                                 |
| `ORVEN_DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS` | no          | `60000`                     | PostgreSQL `idle_in_transaction_session_timeout`.                                                                          |
| `ORVEN_DATABASE_STARTUP_ATTEMPTS`               | no          | `5`                         | Connection attempts at start-up (exponential backoff, max 8 s apart).                                                      |
| `ORVEN_SHUTDOWN_TIMEOUT_MS`                     | no          | `25000`                     | Force exit if graceful shutdown takes longer.                                                                              |
| `ORVEN_SESSION_IDLE_MINUTES`                    | no          | `120`                       | Session idle timeout.                                                                                                      |
| `ORVEN_SESSION_ABSOLUTE_HOURS`                  | no          | `168`                       | Absolute session lifetime.                                                                                                 |
| `ORVEN_PREVIEW_TTL_MINUTES`                     | no          | `30`                        | Lifetime of preview links.                                                                                                 |
| `ORVEN_AUTO_MIGRATE`                            | no          | `false` (forced by compose) | Let the server migrate at startup. Keep `false`; the `migrate` job does it.                                                |
| `ORVEN_HOST`, `ORVEN_PORT`                      | no          | `0.0.0.0`, `3000` (image)   | Listen address inside the container.                                                                                       |
| `ORVEN_MEDIA_DIR`                               | no          | `/var/lib/orven/media`      | Upload directory. Must be a volume.                                                                                        |
| `ORVEN_ADMIN_DIR`                               | no          | `/app/admin`                | Built admin SPA, served at `/admin`. Unset it to run the API without the admin.                                            |
| `ORVEN_IMAGE`                                   | no          | `orven-server:local`        | Local tag of the image that Compose builds for `migrate` and `orven` (compose only; never pulled).                         |

## Health endpoints

| Endpoint            | Meaning                                                                                |
| ------------------- | -------------------------------------------------------------------------------------- |
| `GET /health`       | Liveness: the process answers HTTP. Used by the image `HEALTHCHECK`.                   |
| `GET /health/ready` | Readiness: the database is reachable **and** no migration is pending; otherwise `503`. |

The compose template overrides the healthcheck with `/health/ready`, so `docker compose ps` shows
`healthy` only when the server can serve requests. In Kubernetes, use `/health` for the liveness
probe and `/health/ready` for the readiness probe.

## Migrations

Migrations run as a separate one-shot job, never implicitly inside the server
(`ORVEN_AUTO_MIGRATE=false`):

- `docker compose up` starts `postgres`, waits until it is healthy, runs `migrate`, and starts
  `orven` only if `migrate` exits with code 0. With nothing to do, the job logs
  `Database is up to date`.
- If a migration fails, `docker compose up` exits non-zero, `orven` stays in state `Created`, and
  the old server (if any) is not replaced. The job's log has the cause:
  `docker compose logs migrate`.
- If the server is ever started against a database with pending migrations, `/health/ready`
  returns `503` and the container becomes `unhealthy`.

Manual commands:

```bash
docker compose run --rm migrate node dist/cli/migrate.js status
docker compose run --rm migrate                              # apply pending migrations
```

Migrations run with the same lock and statement timeouts as the server (10 s and 30 s by default).
A migration that has to wait for a lock on a busy table, or that runs longer, fails instead of
blocking the database; nothing is applied and the server is not replaced. To give one run more
time, pass larger limits to the job, for example:

```bash
docker compose run --rm -e ORVEN_DATABASE_LOCK_TIMEOUT_MS=60000 \
  -e ORVEN_DATABASE_STATEMENT_TIMEOUT_MS=600000 migrate
```

Migrations are **forward-only** in production. `migrate.js down` exists for development; do not
rely on it to roll back a release.

## Upgrades

1. **Back up** the database and the media volume (next section).
2. Check out the new release and build it: `git fetch --tags && git checkout <new release tag>`,
   then `docker compose build`. Tag the previous image first if you want to keep it for a rollback
   (`docker tag orven-server:local orven-server:<old version>`), or set `ORVEN_IMAGE` to a
   versioned local tag such as `orven-server:<version>`.
3. Apply migrations and restart: `docker compose up -d`. Compose runs `migrate` with the new image
   first and recreates `orven` only after it succeeded. There is no `docker compose pull` step: the
   server image is never pulled.
4. Check: `docker compose ps`, `curl -fsS http://127.0.0.1:3000/health/ready`.

Upgrading from a version before the OPS-01 fix: if your `orven.env` still sets `ORVEN_IMAGE` to
the old Docker Hub name, change it to `orven-server:local` (or a versioned local tag). With
`pull_policy: build` the old value would only name your local build, never pull it, but the name
belongs to a namespace this project does not own. `pnpm check:images` cannot see your `orven.env`.

Rollback: an older image cannot be assumed to work on a database migrated by a newer one, because
migrations are forward-only. To roll back, restore the backup taken in step 1 and start the older
image. Keep versioned local tags (`orven-server:<version>`) so you know what to roll back to.

## Backup and restore

### PostgreSQL

```bash
# Backup (custom format, compressed)
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > orven-$(date +%Y%m%d-%H%M%S).dump

# Restore into the running database (stop the server first)
docker compose stop orven
docker compose exec -T postgres sh -c \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner' \
  < orven-YYYYMMDD-HHMMSS.dump
docker compose up -d
```

### Media volume

The archive is streamed through stdout, so no host directory has to be writable by the
container user:

```bash
# Backup
docker compose run --rm --no-deps -T --entrypoint tar orven \
  -czf - -C /var/lib/orven/media . > media-$(date +%Y%m%d-%H%M%S).tar.gz

# Restore (stop the server first)
docker compose stop orven
docker compose run --rm --no-deps -T --entrypoint tar orven \
  -xzf - -C /var/lib/orven/media < media-YYYYMMDD-HHMMSS.tar.gz
docker compose up -d
```

Take database and media backups together: media records live in the database, files in the
volume. Store backups off the host and test restores regularly.

`docker compose down` keeps both volumes. **`docker compose down -v` deletes all data.**

## Reverse proxy and TLS

OrvenCMS speaks plain HTTP and expects a reverse proxy (Caddy, Traefik, nginx) to terminate TLS:

- **HTTPS is required in production.** Session cookies are `Secure` with the `__Host-` prefix, so
  browsers send them only over HTTPS. `ORVEN_COOKIE_SECURE=false` is rejected in production.
- Proxy everything (`/v1`, `/admin`, `/media`, `/health`, `/openapi.json`) to the container on
  one origin. The admin talks to the API on the same origin; its Content Security Policy allows
  only `'self'`.
- Set `ORVEN_PUBLIC_URL` to the HTTPS origin users see.
- List the address the proxy connects from in `ORVEN_TRUSTED_PROXIES`, and nothing else. For a
  proxy on the host that is the gateway of the compose network (`docker network inspect
<project>_default`, field `Gateway`), not `127.0.0.1`. The server reads `X-Forwarded-For` only
  from those peers, walks it from the right and ignores entries a client added. Without a proxy,
  leave it empty. A missing entry fails safe: all clients then share the proxy's rate-limit
  bucket. The old `ORVEN_TRUST_PROXY=true` trusted every peer and now stops the server at start-up
  ([ADR 0018](../architecture/decisions/0018-trusted-proxies.md)).
- Keep the published port on `127.0.0.1` (the default) when the proxy runs on the same host.
  Trusting the gateway trusts every connection Docker relays to the container through it, not
  only the proxy's: any local process that connects to the published port can then choose its
  own address with `X-Forwarded-For`. So publish the port only on `127.0.0.1` and let nothing
  but the proxy connect to it locally. Where possible, run the proxy in the compose network
  instead and list its container address.

Minimal Caddyfile:

```caddyfile
cms.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

## Recovery CLI

The operator CLI runs inside the image and needs only database access. It never reopens setup.

```bash
docker compose run --rm -T orven node dist/cli/admin.js status
printf '%s\n' "$NEW_PASSWORD" | \
  docker compose run --rm -T orven node dist/cli/admin.js reset-password --email admin@example.com
docker compose run --rm orven node dist/cli/admin.js grant-owner \
  --email new@example.com --name "New Admin" --organization <organization-id>
docker compose run --rm -T orven node dist/cli/admin.js purge-sessions
```

Passwords come from a hidden prompt (with a TTY) or from the first line of stdin, never from
arguments. `reset-password` ends every session of the account.

## Signals and shutdown

The server runs as PID 1 (`node dist/main.js`, no npm or shell wrapper). On `SIGTERM` it logs
`Shutting down`, stops the HTTP server and the database pool, and exits with code 0. The compose
template allows 30 seconds (`stop_grace_period`). The server does not spawn child processes, so
no init process is needed; add `init: true` (compose) or `--init` (`docker run`) if you extend the
image with tools that do.
