# Self-hosted template

A production-style deployment of OrvenCMS: PostgreSQL 16, a one-shot migration job and the server
(API plus admin UI under `/admin`).

```bash
cp orven.env.example orven.env && chmod 600 orven.env
# Replace every change-me value: openssl rand -hex 24 / openssl rand -base64 48
export COMPOSE_ENV_FILES=orven.env      # or: docker compose --env-file orven.env ...
docker compose up -d
docker compose ps                       # orven: healthy, migrate: exited (0)
curl -fsS http://127.0.0.1:3000/health/ready
```

Then open `https://<your host>/admin/` and complete the setup wizard (with `ORVEN_SETUP_TOKEN`).

| Service    | What it does                                                                         |
| ---------- | ------------------------------------------------------------------------------------ |
| `postgres` | `postgres:16-alpine`, volume `postgres-data`, healthcheck `pg_isready`               |
| `migrate`  | `node dist/cli/migrate.js up`, then exits. A failure keeps `orven` from starting.    |
| `orven`    | The server on `127.0.0.1:3000`, media in volume `media`, healthcheck `/health/ready` |

What you need to provide:

- **The image.** Build it from the repository root with
  `docker build -f infrastructure/docker/Dockerfile -t orvencms/server:latest .`, set
  `ORVEN_IMAGE` to a tag you built or pulled, or uncomment the `build:` section in
  `docker-compose.yml`.
- **Secrets** in `orven.env`: `POSTGRES_PASSWORD`, `ORVEN_PREVIEW_SECRET` (at least 32 characters)
  and `ORVEN_SETUP_TOKEN` (required in production before setup can run). Nothing secret is hardcoded in the compose file; missing
  values stop `docker compose` with an error. Never commit `orven.env` (it is git-ignored).
- **TLS termination.** Put a reverse proxy (Caddy, Traefik, nginx) in front of port 3000. Session
  cookies are `Secure`, so browsers need HTTPS. Set `ORVEN_PUBLIC_URL` and, behind exactly one
  proxy, `ORVEN_TRUST_PROXY=true`.
- **Backups** of the database (`pg_dump`) and the `media` volume, taken together.

Everyday commands:

```bash
docker compose logs -f orven
docker compose run --rm -T orven node dist/cli/admin.js status          # recovery CLI
docker compose pull && docker compose up -d                             # upgrade: migrate, then restart
docker compose down                                                     # stop; keeps volumes
```

`docker compose down -v` deletes the database and all media.

Full guide (environment variables, upgrades, rollback, backup and restore, reverse proxy, health
endpoints): [docs/guides/docker-deployment.md](../../docs/guides/docker-deployment.md).

Status: _Fully implemented_. The stack was built and run end to end (fresh volumes, setup,
uploads, restart persistence, failed migration, graceful shutdown, recovery CLI). Results:
[docs/development/docker-validation-report.md](../../docs/development/docker-validation-report.md).
