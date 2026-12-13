# Self-hosted template

A production-style deployment of OrvenCMS: PostgreSQL 16, a one-shot migration job and the server
(API plus admin UI under `/admin`).

```bash
cp orven.env.example orven.env && chmod 600 orven.env
# Replace every change-me value: openssl rand -hex 24 / openssl rand -base64 48
export COMPOSE_ENV_FILES=orven.env      # or: docker compose --env-file orven.env ...
docker compose build                    # builds the server image from this checkout
docker compose up -d
docker compose ps                       # orven: healthy, migrate: exited (0)
curl -fsS http://127.0.0.1:3000/health/ready
```

Then open `https://<your host>/admin/` and complete the setup wizard (with `ORVEN_SETUP_TOKEN`).

| Service    | What it does                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------- |
| `postgres` | `postgres:16.16-alpine3.25` (digest-pinned), volume `postgres-data`, healthcheck `pg_isready` |
| `migrate`  | `node dist/cli/migrate.js up`, then exits. A failure keeps `orven` from starting.             |
| `orven`    | The server on `127.0.0.1:3000`, media in volume `media`, healthcheck `/health/ready`          |

What you need to provide:

- **A checkout of the official repository** at the release you want to run. `docker compose build`
  builds the server image (`orven-server:local`) from it. No official image is published to any
  registry, and Compose is configured never to pull the server image (`pull_policy: build`). Base
  images (Node, PostgreSQL) are pinned by version and sha256 digest.
- **Secrets** in `orven.env`: `POSTGRES_PASSWORD`, `ORVEN_PREVIEW_SECRET` (at least 32 characters)
  and `ORVEN_SETUP_TOKEN` (required in production before setup can run). Nothing secret is hardcoded in the compose file; missing
  values stop `docker compose` with an error. Never commit `orven.env` (it is git-ignored).
- **TLS termination.** Put a reverse proxy (Caddy, Traefik, nginx) in front of port 3000. Session
  cookies are `Secure`, so browsers need HTTPS. Set `ORVEN_PUBLIC_URL` and list the proxy's address
  in `ORVEN_TRUSTED_PROXIES` (see `docs/guides/docker-deployment.md`).
- **Backups** of the database (`pg_dump`) and the `media` volume, taken together.

Everyday commands:

```bash
docker compose logs -f orven
docker compose run --rm -T orven node dist/cli/admin.js status          # recovery CLI
git checkout <new release tag> && docker compose build && docker compose up -d   # upgrade
docker compose down                                                     # stop; keeps volumes
```

`docker compose down -v` deletes the database and all media.

Full guide (environment variables, upgrades, rollback, backup and restore, reverse proxy, health
endpoints): [docs/guides/docker-deployment.md](../../docs/guides/docker-deployment.md).

Status: _Foundation created_ (validated locally, not yet in CI; see OPS-02). The stack was built and
run end to end (fresh volumes, setup, uploads, restart persistence, failed migration, graceful
shutdown, recovery CLI). Results:
[docs/development/docker-validation-report.md](../../docs/development/docker-validation-report.md).
