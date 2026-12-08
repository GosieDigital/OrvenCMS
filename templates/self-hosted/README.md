# Self-hosted template

A minimal production-style deployment: the OrvenCMS server and PostgreSQL 16.

```bash
cp .env.example .env    # replace every CHANGE ME value
docker compose up -d
curl http://localhost:3000/health/ready
```

What you need to provide:

- **A server image.** Build it from the repository root with
  `docker build -f infrastructure/docker/Dockerfile -t orvencms/server .`, or uncomment the
  `build:` section in `docker-compose.yml`.
- **An OpenID Connect provider.** OrvenCMS validates access tokens (issuer, audience, signature via
  JWKS) and keeps roles and permissions in its own database. The first user who creates an
  organization becomes its owner.
- **TLS termination.** Put a reverse proxy (Caddy, Traefik, nginx) in front of port 3000.
- **Backups** of the `postgres-data` volume.

The admin UI (`apps/admin`) is a static single-page app. Build it with
`pnpm --filter @orven/admin build` and serve `apps/admin/dist` from your reverse proxy, routing
`/api/*` to the server with the `/api` prefix stripped.

Status: this template is a starting point. It has been validated with `docker compose config`, but
not yet run end to end as a container stack.
