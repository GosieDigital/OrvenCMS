# syntax=docker/dockerfile:1.7@sha256:a57df69d0ea827fb7266491f2813635de6f17269be881f696fbfdf2d83dda33e
#
# Production image for OrvenCMS: the server (apps/server) plus the built admin SPA
# (apps/admin), served by the server under /admin.
#
# Build from the repository root:
#
#   docker build -f infrastructure/docker/Dockerfile -t orven-server:local .
#
# Behind a TLS-intercepting proxy, pass its CA bundle as a build secret. It is
# mounted only into the steps that download packages and never stored in a layer:
#
#   docker build --secret id=ca,src=/path/to/ca-bundle.crt \
#     -f infrastructure/docker/Dockerfile -t orven-server:local .
#
# No official OrvenCMS image is published to any registry (see ADR 0016): build
# it yourself from a checkout of the repository.
#
# See docs/development/docker-development.md and ADR 0012.

# Base image pinned by version AND digest (OPS-01): the digest makes builds
# reproducible and fails the build if the tag is re-pointed. To upgrade, pull
# the new tag, verify it, and replace both parts; see
# docs/development/docker-development.md#base-images.
ARG NODE_IMAGE=node:22.23.5-alpine3.25@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694

# ---------------------------------------------------------------------------
# base: Node + pnpm (version pinned by "packageManager" in package.json)
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    npm_config_store_dir=/pnpm/store \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    TURBO_TELEMETRY_DISABLED=1 \
    DO_NOT_TRACK=1 \
    CI=true
# `with-build-ca CMD...` trusts the optional `ca` build secret for this one command.
RUN printf '%s\n' '#!/bin/sh' \
      'if [ -s /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi' \
      'exec "$@"' > /usr/local/bin/with-build-ca \
 && chmod 0755 /usr/local/bin/with-build-ca
WORKDIR /repo
COPY package.json ./
RUN --mount=type=secret,id=ca,required=false \
    with-build-ca corepack enable \
 && with-build-ca corepack install

# ---------------------------------------------------------------------------
# deps: download every package in the lockfile into the pnpm store. Depends
# only on the lockfile, so source changes do not invalidate it.
# ---------------------------------------------------------------------------
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=secret,id=ca,required=false \
    --mount=type=cache,id=orven-pnpm-store,target=/pnpm/store \
    with-build-ca pnpm fetch --frozen-lockfile

# ---------------------------------------------------------------------------
# build: offline install from the store, build server + admin, then create a
# self-contained production bundle with only production dependencies.
# ---------------------------------------------------------------------------
FROM deps AS build
COPY . .
RUN --mount=type=cache,id=orven-pnpm-store,target=/pnpm/store \
    pnpm install --offline --frozen-lockfile \
      --filter "@orven/server..." --filter "@orven/admin..."
RUN --mount=type=cache,id=orven-turbo,target=/repo/.turbo/cache \
    pnpm turbo run build --filter=@orven/server... --filter=@orven/admin...
# Lockfile-based deploy (exact versions, `--offline`: only from the store filled by
# `pnpm fetch`). pnpm 10 requires inject-workspace-packages for it; it is enabled
# for this command only, so development keeps symlinked workspace packages.
RUN --mount=type=cache,id=orven-pnpm-store,target=/pnpm/store \
    pnpm --config.inject-workspace-packages=true \
      --filter @orven/server deploy --prod --offline /out \
 && cd /out \
 && rm -rf src .turbo tsconfig*.json vitest.config.* eslint.config.* \
 && find . -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.mts' -o -name '*.cts' \
      -o -name '*.d.ts.map' -o -name '*.test.js' -o -name '*.tsbuildinfo' \) -delete \
 && find . -depth -type d \( -name test -o -name tests -o -name __tests__ \) \
      -path '*/node_modules/*' -exec rm -rf {} + \
 && mkdir -p /out/admin \
 && cp -R /repo/apps/admin/dist/. /out/admin/

# ---------------------------------------------------------------------------
# runtime: Node on Alpine, non-root, production files only.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
LABEL org.opencontainers.image.title="OrvenCMS" \
      org.opencontainers.image.description="API-first, multi-tenant headless CMS for hospitality" \
      org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production \
    ORVEN_HOST=0.0.0.0 \
    ORVEN_PORT=3000 \
    ORVEN_MEDIA_DIR=/var/lib/orven/media \
    ORVEN_ADMIN_DIR=/app/admin
WORKDIR /app
# The server and the migrate CLI need only `node`. The package managers bundled
# with the base image (npm, npx, corepack, yarn) are removed: they are never used
# at runtime, they would help an attacker after a compromise, and they carried
# every vulnerability scanners reported for this image (OPS-07). Their files stay
# in the base image's lower layer, so this does not shrink the image; it removes
# them from the container filesystem.
# Application files stay owned by root (read-only for the app user); only the
# media directory is writable by `node` (uid 1000).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
      /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && mkdir -p /var/lib/orven/media \
 && chown -R node:node /var/lib/orven \
 && chmod 0750 /var/lib/orven/media
COPY --from=build /out /app
USER node
VOLUME ["/var/lib/orven/media"]
EXPOSE 3000
# Liveness only: the process answers HTTP. Readiness (database reachable, no
# pending migrations) is GET /health/ready; the compose template checks that.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.ORVEN_PORT||3000)+'/health',{signal:AbortSignal.timeout(4000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
STOPSIGNAL SIGTERM
# Exec form: node is PID 1 and receives SIGTERM directly (main.ts shuts down gracefully).
CMD ["node", "dist/main.js"]
