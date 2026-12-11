# 0012 – Container image and migration strategy

- Status: Accepted
- Date: 2026-12-08

## Context

Self-hosters run OrvenCMS with Docker (see `templates/self-hosted`). The image has to be small,
reproducible from the lockfile and free of build tooling, sources and secrets. It must run without
root and shut down cleanly. It also has to work for contributors behind TLS-intercepting proxies
without leaking their CA into published images. The admin SPA should not need a second container
or a separate web server: the server already serves it under `/admin` (ADR 0010).

Schema changes are a second concern. Running migrations inside the server at startup
(`ORVEN_AUTO_MIGRATE=true`) couples every replica's start to schema changes: several replicas race
for the migration lock, and a failed migration crash-loops the server. Operators need a clear
point where an upgrade can stop before the new code serves traffic.

The first Dockerfile (Debian `bookworm-slim`, `pnpm deploy --legacy`, no admin) had never been
built. When it was built for this decision, it produced a 351.6 MB image.

## Decision

1. **One image, multi-stage build** (`infrastructure/docker/Dockerfile`):
   `base` (pnpm via corepack) → `deps` (`pnpm fetch`, lockfile only, BuildKit cache mount) →
   `build` (offline frozen install, `turbo run build` for `@orven/server` and `@orven/admin`,
   `pnpm deploy --prod --offline`) → `runtime`.
2. **Runtime base `node:22-alpine`.** The production dependency graph is pure JavaScript (`pg`,
   `kysely`, `hono`, `zod`, `jose`, …), so musl causes no native-module problems. Alpine is about
   90 MB smaller than `bookworm-slim` and still has a shell for `docker compose exec` and
   debugging.
3. **Lockfile-exact production bundle.** `pnpm deploy` runs in its lockfile mode with
   `--config.inject-workspace-packages=true` for that command only. The repository setting stays
   unchanged, so development keeps symlinked workspace packages. `--legacy` is not used because it
   re-resolves semver ranges against the registry. TypeScript sources, declaration files and tests
   are pruned from the bundle.
4. **Hardened runtime.** User `node` (uid 1000). Application files are owned by root and
   read-only. Only `/var/lib/orven/media` (a `VOLUME`) is writable. `node dist/main.js` runs in
   exec form as PID 1 and handles `SIGTERM` itself (`STOPSIGNAL SIGTERM`); no npm, pnpm or tini.
   The `HEALTHCHECK` (liveness, `GET /health`) uses `node`, so no curl is installed. The compose
   template adds a read-only root file system, `cap_drop: ALL` and `no-new-privileges`.
5. **Build secrets, never layers.** A proxy CA is passed as an optional BuildKit secret
   (`--secret id=ca,…`, `required=false`). It is mounted only into the download steps and
   activated through `NODE_EXTRA_CA_CERTS` for one command.
6. **Migrations as a one-shot job.** The compose template has a `migrate` service (same image,
   `node dist/cli/migrate.js up`, `restart: "no"`). The `orven` service depends on it with
   `condition: service_completed_successfully` and sets `ORVEN_AUTO_MIGRATE=false`. As a second
   line of defense, `GET /health/ready` returns 503 while migrations are pending, and the compose
   healthcheck uses it.
7. **Migrations are forward-only in production.** Rolling back means restoring the pre-upgrade
   backup and starting the older image. `migrate down` is a development tool.

## Consequences

- The measured image is 256.3 MB, down from 351.6 MB (−27.1 %), and now includes the admin.
  About 240 MB of that is the `node:22-alpine` base; the application layer is 15.4 MB. Numbers
  and the commands behind them are in `docs/development/docker-validation-report.md`.
- A failed migration stops `docker compose up` (non-zero exit) before the new server starts. The
  cause is in `docker compose logs migrate`.
- Kubernetes and other orchestrators can use the same image for a migration `Job` or init
  container, and `/health` / `/health/ready` for liveness and readiness probes.
- The base image still contains npm, corepack and yarn. They are unused at runtime. Deleting them
  in a later layer would not shrink the image; removing them needs a custom base or a distroless
  image.
- The `HEALTHCHECK` starts a short-lived Node process every 15 seconds. This is acceptable for a
  single-node deployment.
- musl and glibc differ in DNS resolution and some locale behavior. Should a future production
  dependency need native glibc binaries, revisit the base image.

## Alternatives considered

- **`node:22-bookworm-slim`**: glibc compatibility, but about 90 MB larger with no current benefit.
- **Distroless (`gcr.io/distroless/nodejs22-debian12`)**: smaller attack surface and no npm, but
  no shell for operators, uid 65532 instead of 1000 (volume ownership changes), and no Alpine
  package manager for diagnostics. Can be offered later as a second variant.
- **Auto-migrate in the server**: simpler compose file, but it races between replicas, hides
  failures in crash loops, and mixes schema changes with serving traffic. It is still available
  (`ORVEN_AUTO_MIGRATE=true`) for single-process installs.
- **Separate admin container (nginx)**: one more image to build, patch and route, plus
  cross-origin cookie and CSP concerns. The server already serves the SPA with a strict CSP.
- **Copying the CA certificate into the build**: it would persist in a layer and ship to every
  user of the image.
