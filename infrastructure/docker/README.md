# Docker image

`Dockerfile` builds a production image of the OrvenCMS server. Build it from the repository root:

```bash
docker build -f infrastructure/docker/Dockerfile -t orvencms/server .
```

The build stage installs with the lockfile, builds `@orven/server` and the workspace packages it
depends on, then runs `pnpm deploy --prod` to make a self-contained bundle. The runtime stage runs as
the unprivileged `node` user, listens on `0.0.0.0:3000`, and has a health check on `/health/ready`.

Configuration is via environment variables (see `/.env.example`). In production you must set
`DATABASE_URL` and `ORVEN_AUTH_MODE` (`oidc` with `ORVEN_OIDC_ISSUER`). Migrations run when
`ORVEN_AUTO_MIGRATE=true`, or explicitly with `node dist/cli/migrate.js up`.

> The image recipe was not built in CI or locally yet (no Docker daemon was available while it was
> written). The `pnpm deploy` bundle it relies on was built and started outside Docker.
