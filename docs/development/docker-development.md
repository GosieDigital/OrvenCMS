# Docker for development

Two different things use Docker in this repository:

| Purpose                  | File                                            | Used by                        |
| ------------------------ | ----------------------------------------------- | ------------------------------ |
| Local services for `dev` | `infrastructure/development/docker-compose.yml` | `pnpm infra:up` / `infra:down` |
| Production image         | `infrastructure/docker/Dockerfile`              | self-hosting, release builds   |
| Production-like stack    | `templates/self-hosted/docker-compose.yml`      | operators, validation          |

## Local development services

```bash
pnpm infra:up                         # PostgreSQL 16 on 127.0.0.1:5432 (orven/orven, dev only)
pnpm db:migrate && pnpm db:seed && pnpm dev
pnpm infra:down                       # stop (data stays in the orvencms-dev_postgres-data volume)
```

The credentials in that file are for local development only and are bound to `127.0.0.1`. The
server itself runs on the host (`pnpm dev`, with `tsx watch`), not in a container. For the S3 storage
conformance tests, bring your own S3-compatible endpoint (see `infrastructure/development/README.md`).

## Building the production image locally

```bash
docker build -f infrastructure/docker/Dockerfile -t orven-server:dev .
```

Stages:

1. **base**: `node:22.23.5-alpine3.25` pinned by digest (`ARG NODE_IMAGE`), pnpm via corepack (version from `packageManager`).
2. **deps**: `pnpm fetch` with only the lockfile in the context, into a BuildKit cache mount
   (`id=orven-pnpm-store`). Source changes do not invalidate this stage.
3. **build**: `pnpm install --offline --frozen-lockfile` for the server and admin dependency
   graphs, `turbo run build` (cache mount `id=orven-turbo`), then
   `pnpm deploy --prod --offline` into `/out`. TypeScript sources, declaration files and tests are
   removed from the bundle; the admin `dist/` is copied to `/out/admin`.
4. **runtime**: the same pinned Node image with `/out` at `/app`, user `node`. The base image's
   package managers (npm, npx, corepack, yarn) are deleted in the stage's first `RUN`: the server
   and the migrate CLI need only `node`. The files stay in the base layer, so the image does not
   get smaller. They are gone from the container's merged filesystem and from scans of it (Trivy's
   default), but the base layer still contains them: anyone with the image can extract them, and
   scanners that inspect every layer may still report them. Removing them from the layers needs a
   different base (P3-03b or later).

`pnpm deploy` uses the workspace lockfile, so the image gets exactly the locked versions. pnpm 10
requires `inject-workspace-packages=true` for that mode; the Dockerfile sets it **only for the
deploy command** (`--config.inject-workspace-packages=true`). The repository setting stays
unchanged, so workspace packages remain symlinked during development. Do not switch to
`deploy --legacy`: it re-resolves version ranges against the registry instead of the lockfile.

The `.dockerignore` keeps `node_modules`, `dist`, `.git`, `.env*`, keys and certificates, test
output, docs, examples, infrastructure and templates out of the build context.

### Behind a TLS-intercepting proxy (corporate networks, sandboxes)

If `pnpm fetch` or `corepack` fails with `SELF_SIGNED_CERT_IN_CHAIN` or
`unable to get local issuer certificate`, pass your proxy's CA bundle as a **build secret**:

```bash
docker build \
  --secret id=ca,src=/path/to/ca-bundle.crt \
  -f infrastructure/docker/Dockerfile -t orven-server:dev .
```

The secret is mounted at `/run/secrets/ca` only in the two steps that download (`corepack
install`, `pnpm fetch`). A small wrapper (`with-build-ca`) sets `NODE_EXTRA_CA_CERTS` for that one
command when the secret is present. The secret is optional (`required=false`); without it, the
build uses the normal public CAs. The certificate is never written to a layer and never appears
in `docker history`. Do not `COPY` a CA file into the image or add it via `ARG`/`ENV`: both persist.

If the proxy is only reachable from the host network, add `--network host`. If the registry has
to be reached through an HTTP proxy, pass it as a build argument for that build
(`--build-arg HTTPS_PROXY=http://proxy:3128`). Docker treats the `*_PROXY` build arguments as
predefined: they are not recorded in the image history unless a Dockerfile `ARG` declares them,
and this Dockerfile does not.

### Inspecting the image

```bash
docker image inspect -f '{{.Size}}' orven-server:dev
docker history orven-server:dev
docker run --rm orven-server:dev id                          # uid=1000(node)
docker run --rm orven-server:dev ls /app /app/node_modules/.pnpm
```

### Running the production-like stack

Copy the template into a scratch directory so your real `orven.env` never lands in the repository:

```bash
mkdir -p /tmp/orven-stack && cp templates/self-hosted/docker-compose.yml /tmp/orven-stack/
cp templates/self-hosted/orven.env.example /tmp/orven-stack/orven.env   # then edit the values
cd /tmp/orven-stack
echo "ORVEN_IMAGE=orven-server:dev" >> orven.env
COMPOSE_ENV_FILES=orven.env docker compose -p orven-local up -d --wait
COMPOSE_ENV_FILES=orven.env docker compose -p orven-local down -v       # removes all data
```

Over plain HTTP the server still issues `Secure` cookies in production mode. Browsers and curl
accept them on `http://localhost`. For any other host name, use HTTPS through a reverse proxy.

The measured results of the last full validation are in
[docker-validation-report.md](docker-validation-report.md).

## Base images

Every container image the project uses is pinned by version **and** sha256 digest (OPS-01,
[ADR 0016](../architecture/decisions/0016-container-supply-chain-and-docker-ci.md)): the Node
base of the Dockerfile (`ARG NODE_IMAGE`), PostgreSQL in the compose files and in CI. A digest
makes builds reproducible and fails the build if a tag is re-pointed. `pnpm check:images`
(part of `pnpm check`) fails on unpinned images, on the `latest` tag and on any reference to the
Docker Hub image name the deployment template used to default to, a namespace this project does not
own (see `scripts/check-image-references.mjs`).

To upgrade a base image:

```bash
docker pull node:22.<new>-alpine3.<x>
docker image inspect --format '{{index .RepoDigests 0}}' node:22.<new>-alpine3.<x>
# replace version and digest in infrastructure/docker/Dockerfile (ARG NODE_IMAGE),
# rebuild, run the Docker validation (docs/development/docker-validation-report.md)
```

Use the digest of the multi-architecture index (what `RepoDigests` shows after pulling the tag),
not of a single platform. Review the upstream release notes before changing the major version.
