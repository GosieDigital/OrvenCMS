# syntax=docker/dockerfile:1
#
# Production image for the OrvenCMS server (apps/server).
# Build from the repository root:
#
#   docker build -f infrastructure/docker/Dockerfile -t orvencms/server .
#
ARG NODE_VERSION=22

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
RUN pnpm turbo run build --filter=@orven/server...
# Self-contained production bundle: server + built workspace packages + prod deps.
RUN pnpm --filter @orven/server deploy --prod --legacy /out \
 && rm -rf /out/src /out/tsconfig*.json /out/vitest.config.ts

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    ORVEN_HOST=0.0.0.0 \
    ORVEN_PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.ORVEN_PORT+'/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/main.js"]
