# Docker validation report

> Historical record. The image tag (`orvencms/server:dev`) and the unpinned base image tags below are
> what this run used on 2026-12-08. Since OPS-01 (ADR 0016) the image is built locally as
> `orven-server:<tag>` and all base images are pinned by digest; see
> `docs/guides/docker-deployment.md` for the current procedure.

- Date: 2026-12-08
- Host: Linux x86_64, Docker Engine 29.9.3 (containerd image store), Buildx 0.39.0, Compose 5.7.1
- Image under test: `orvencms/server:dev`, built from `infrastructure/docker/Dockerfile`
- Stack under test: `templates/self-hosted/docker-compose.yml` (byte-identical copy in a scratch
  directory, project `orven-validate`, published on `127.0.0.1:3300`), secrets generated with
  `openssl rand` for the run and never written to the repository
- Base images were pulled from `mirror.gcr.io` (Docker Hub answered `429 Too Many Requests`) and
  tagged `node:22-alpine` and `postgres:16-alpine`. Node 22.23.5, Alpine 3.25.0.

The build host sits behind a TLS-intercepting proxy, so every build used
`--network host --secret id=ca,src=<proxy CA bundle>`.

## Baseline (previous Dockerfile)

The previous Dockerfile, built **unchanged**, failed in this environment:

```text
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
code: 'SELF_SIGNED_CERT_IN_CHAIN'
```

This failure comes from the proxy, not from the recipe. To get comparable numbers, a scratch
copy was built that adds only the optional CA secret mount to its three download steps. Nothing
else was changed.

| Metric                                | Baseline                                         |
| ------------------------------------- | ------------------------------------------------ |
| Base image                            | `node:22-bookworm-slim` (Debian 12)              |
| `docker image inspect -f '{{.Size}}'` | 351,609,001 bytes                                |
| `docker images`                       | 352 MB disk usage, 82.3 MB content (compressed)  |
| Filesystem layers                     | 7                                                |
| Application layer (`COPY /out`)       | 22.9 MB                                          |
| Largest layers                        | Node 154 MB, Debian rootfs 85.3 MB, yarn 7.33 MB |
| Admin SPA included                    | no                                               |

## New image

| Metric                                | New                                                    |
| ------------------------------------- | ------------------------------------------------------ |
| Base image                            | `node:22-alpine` (Alpine 3.25.0, Node 22.23.5)         |
| `docker image inspect -f '{{.Size}}'` | **256,318,091 bytes**                                  |
| `docker images`                       | 256 MB disk usage, 63.2 MB content (compressed)        |
| Filesystem layers                     | 7                                                      |
| Application layer (`COPY /out`)       | 15.4 MB (server, production `node_modules`, admin SPA) |
| Largest layers                        | Node 163 MB, Alpine rootfs 9.12 MB, yarn/apk 5.48 MB   |
| Admin SPA included                    | yes (`/app/admin`)                                     |
| Build time (warm cache)               | 11 s (`pnpm fetch` and dependencies cached)            |

**Difference: −95,290,910 bytes (−27.1 %)**, with the admin SPA now included. The
`node:22-alpine` base alone is 240 MB (`docker images`), so the application adds about 15 MB.

## Checks

| #   | Check                               | Result | Evidence                                                                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Image builds                        | PASS   | `docker build --network host --secret id=ca,… -f infrastructure/docker/Dockerfile -t orvencms/server:dev .` exit 0                                                                                                                                                                                                                   |
| 2   | Final image size                    | PASS   | 256,318,091 bytes                                                                                                                                                                                                                                                                                                                    |
| 3   | Baseline vs new                     | PASS   | 351,609,001 → 256,318,091 bytes (−27.1 %)                                                                                                                                                                                                                                                                                            |
| 4   | Base image                          | PASS   | `node:22-alpine`, `/etc/os-release`: Alpine 3.25.0                                                                                                                                                                                                                                                                                   |
| 5   | Layer count and largest layers      | PASS   | 7 layers; Node 163 MB, app 15.4 MB, rootfs 9.12 MB, yarn 5.48 MB                                                                                                                                                                                                                                                                     |
| 6   | No dev dependencies                 | PASS   | 0 matches in `/app/node_modules` for vitest, typescript, eslint, tsx, turbo, vite, prettier, @types, esbuild, rolldown, playwright, react, @orven/config, @orven/testing, @orven/sdk                                                                                                                                                 |
| 7   | No sources, tests, `.git`, `.env`   | PASS   | `find /` for `.git`, `.env*`, `*.test.js`, `*.spec.js`, `pnpm-workspace.yaml`, `turbo.json`: none; 0 `*.ts` files under `/app`; no `/repo`, no `/out`                                                                                                                                                                                |
| 8   | Non-root                            | PASS   | `docker run --rm IMAGE id` → `uid=1000(node) gid=1000(node)`; `touch /app/x` → permission denied                                                                                                                                                                                                                                     |
| 9   | Fresh volumes → migrate 0 → healthy | PASS   | `up -d --wait` exit 0 after 12 s; migrate `Exited (0)` with `Up 0001_initial`, `Up 0002_setup_auth_content`; orven `healthy`                                                                                                                                                                                                         |
| 10  | `/health`, `/health/ready`          | PASS   | 200 `{"status":"ok"}`, 200 `{"status":"ready"}`                                                                                                                                                                                                                                                                                      |
| 11  | Setup available                     | PASS   | `GET /v1/setup/status` → `installed:false, setupAvailable:true, requiresSetupToken:true`                                                                                                                                                                                                                                             |
| 12  | Setup via API and admin             | PASS   | `POST /v1/setup` → 201, `__Host-orven_session` cookie (HttpOnly, Secure, SameSite=Strict); repeat → 409; `/admin/` 200 with CSP `default-src 'self'; …`; asset 200; SPA fallback 200; `/admin` → 308                                                                                                                                 |
| 13  | Failed migration blocks startup     | PASS   | Wrong DB password for `migrate` only: `docker compose up --wait` exit 1, migrate `Exited (1)`, orven `Created` (never started), port closed. Orven started alone against an unmigrated DB: `/health` 200, `/health/ready` 503, container `unhealthy`                                                                                 |
| 14  | Graceful shutdown                   | PASS   | `docker compose stop orven` in 269 ms, exit code 0, log `Shutting down {"signal":"SIGTERM"}` then `Runtime stopped`; PID 1 is `node dist/main.js`                                                                                                                                                                                    |
| 15  | Persistence across `down`/`up`      | PASS   | Uploaded PNG (403 without CSRF header, 201 with it) and created a brand. After `down` (volumes kept) and `up`: migrate `Database is up to date`, setup still closed, both brands listed, media listed, file served with identical SHA-256                                                                                            |
| 16  | No secrets in the image             | PASS   | Image env only has `NODE_ENV`, `ORVEN_HOST`, `ORVEN_PORT`, `ORVEN_MEDIA_DIR`, `ORVEN_ADMIN_DIR` and base-image variables. `docker history --no-trunc`: no secret, proxy or CA strings. All 7 layer tarballs from `docker save` scanned for the proxy CA: 0 hits. A `--build-arg HTTPS_PROXY=…` marker: 0 hits in history and inspect |
| 17  | `docker compose config`             | PASS   | Exit 0 with the shipped `orven.env.example` values and with the test values; without values: `required variable POSTGRES_PASSWORD is missing a value`                                                                                                                                                                                |
| 18  | Recovery CLI                        | PASS   | `docker compose run --rm -T orven node dist/cli/admin.js status` printed mode, installed state and the organization; `reset-password` via stdin exit 0. Old session → 401, old password → 401, new password → 200. `purge-sessions` OK                                                                                               |

Additional checks:

- Backup and restore as documented in the deployment guide: `pg_dump -Fc` (38,955 bytes) and a
  media `tar` streamed through stdout. Then a brand row and the media files were deleted, and
  `pg_restore --clean --if-exists` plus the tar restore brought both back (same SHA-256).
- Unedited example values: the server refuses to start
  (`ORVEN_SETUP_TOKEN: Must be at least 16 characters; ORVEN_PREVIEW_SECRET: Must be at least 32 characters`).
- Building without `--secret id=ca` is accepted by the Dockerfile (`required=false`). In this
  environment it then fails at the first download with a TLS error, as expected. A build in an
  environment without an intercepting proxy was **not** run.
- The lockfile-mode `pnpm deploy --offline` resolved only from the store (`reused 37, downloaded 0`).
  `deploy --legacy --offline` failed with `ERR_PNPM_NO_OFFLINE_META`, which shows that legacy mode
  re-resolves ranges against the registry.

## Not verified

- A cold build (empty BuildKit cache), and its duration.
- `grant-owner` through the container (interactive prompt).
- Browser-level admin login. The admin was checked over HTTP only (status, headers, assets).
- Multi-architecture builds (only `linux/amd64` was built).

## Phase 3 runtime hardening (P3-03a, OPS-07)

- Date: 2026-12-11. Same host and Docker Engine as above (29.9.3, containerd image store).
- Base image: `node:22.23.5-alpine3.25`, pulled from `mirror.gcr.io` by the digest pinned in the
  Dockerfile (`sha256:4e5e4d77…`). Docker Hub still answered `429`.
- Images compared, each built from its own clean git worktree:
  - **before**: `main` at `ef0333a`, image `sha256:1bfff26c…`;
  - **after**: the P3-03a change on top of `ef0333a`, image `sha256:67ac59a2…`.
- Change under test: the runtime stage's first `RUN` deletes `/usr/local/lib/node_modules/npm`,
  `/usr/local/lib/node_modules/corepack`, `/opt/yarn-*` and the `npm`, `npx`, `corepack`, `yarn`
  and `yarnpkg` entry points. Nothing else in the Dockerfile changed.

| #   | Check             | Result | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ----------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Clean rebuild     | PASS   | `docker builder prune -af`, then `docker build --no-cache --network host --secret id=ca,… -f infrastructure/docker/Dockerfile` for both worktrees: exit 0 (35 s before, 34 s after)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2   | Trivy scan        | PASS   | Trivy 0.58.1 (`mirror.gcr.io/aquasec/trivy:0.58.1`), DB updated 2026-12-11 19:05 UTC, `image --input <docker save tar> --scanners vuln`. Before: Alpine 0, Node.js 51 (1 Critical, 34 High, 15 Medium, 1 Low), all 51 under `/usr/local/lib/node_modules/npm` (the Critical: CVE-2026-137199, `cross-spawn` 7.0.6 bundled in npm, fixed in 7.1.0). After: **Alpine 0, Node.js 0**                                                                                                                                                                                                                                                                                                     |
| 3   | SBOM              | PASS   | `trivy image --format cyclonedx` (CycloneDX 1.6). Before: 256 components (236 npm, 19 apk), including `npm@10.9.9`, `yarn@1.22.22`, `corepack@0.36.0`. After: 58 components (38 npm, 19 apk); every npm component is under `/app` (the 10 `@orven/*` workspace packages, `server`, and the locked production dependencies: `hono`, `pg`, `kysely`, `zod`, `jose`, …); **no** npm, yarn or corepack                                                                                                                                                                                                                                                                                    |
| 4   | Non-root          | PASS   | `docker run --rm --entrypoint id` → `uid=1000(node) gid=1000(node)`; `/app` and `/app/dist` are `root:root 755`, `touch /app/x` → permission denied; `/var/lib/orven/media` is `node:node 750`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 5   | Read-only runtime | PASS   | All containers ran with `--read-only --cap-drop ALL --security-opt no-new-privileges:true` (server also `--tmpfs /tmp`, media in a named volume) against a fresh PostgreSQL 16 database. `migrate up` #1: 7 migrations; #2: `Database is up to date`, both exit 0. `/health` 200, `/health/ready` 200. `POST /v1/setup` 201 (`__Host-orven_session`, HttpOnly, Secure, SameSite=Strict), repeat 409. PNG upload with session cookie and `x-orven-csrf` 201; file and `.meta.json` written to the volume. Inside the server: `touch /app/x` and `touch /x` → read-only file system, `/tmp` writable; PID 1 `node dist/main.js`, `CapEff: 0`, `NoNewPrivs: 1`; 0 error lines in the log |
| 6   | No build secrets  | PASS   | `docker history --no-trunc` (20 entries): 0 matches for certificate, proxy, secret, password or token strings. Filesystem: no `.env*`, `.npmrc`, `.git`, `*.key`, no `/run/secrets`; the only `*.pem` are Alpine's public `cert.pem`. All 7 layer tarballs from `docker save` searched for the 4 certificates that are in the build's CA secret but not in Alpine's public bundle: 0 hits. Secrets for check 5 were generated per run and never written to the repository                                                                                                                                                                                                             |
| 7   | Image size        | INFO   | Before 256,724,992 bytes, after 256,750,143 bytes (+25,151 bytes, `docker image inspect -f '{{.Size}}'`; `docker images` 257 MB for both). The removed files (18 MB of `/usr/local/lib/node_modules` plus yarn) live in the base image's lower layer, so deleting them adds whiteouts and cannot reduce the size. The gain is attack surface and scanner noise, not bytes                                                                                                                                                                                                                                                                                                             |

Notes:

- Scope of "removed": the files are gone from the container's merged filesystem and from Trivy's
  default scan, which looks at that filesystem. The base image layer still contains them, so anyone
  with the image can extract them, and scanners that inspect every layer (for example Grype with
  `--scope all-layers`) may still report them. Removing them from the layers needs a different base
  (copying `node` into a fresh or node-only base), which is a P3-03b-or-later decision.

- `ENV YARN_VERSION=1.22.22` is inherited from the base image config. It is only a string; yarn is
  not present.
- Storing the SBOM as a CI artifact and running Trivy in CI are part of P3-03b (CI Docker job), not
  this change.
- Not verified: building without an intercepting proxy, multi-architecture builds, and the compose
  stack end to end (the read-only check used `docker run` with the same hardening options that
  `templates/self-hosted/docker-compose.yml` sets).
