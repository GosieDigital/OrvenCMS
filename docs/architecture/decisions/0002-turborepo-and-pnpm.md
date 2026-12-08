# 0002 – Turborepo and pnpm workspaces

- Status: Accepted
- Date: 2026-12-08

## Context

The modular monolith (ADR 0001) is split into about twenty packages and apps. We need fast,
reproducible installs, strict dependency isolation, and a task runner that understands the package
graph and caches results locally and in CI.

## Decision

- **pnpm workspaces** (`pnpm-workspace.yaml`: `apps/*`, `packages/*`, `tests/*`). pnpm's
  non-flat `node_modules` makes a package fail when it imports something it did not declare.
  Internal dependencies use the `workspace:*` protocol. The pnpm version is pinned through
  `packageManager`.
- **Turborepo** orchestrates `build`, `dev`, `lint`, `typecheck`, `test`, `test:watch`,
  `test:integration`, `test:e2e` and `clean`. `build` depends on `^build`, and every task that can be
  cached declares its outputs and the environment variables it reads.
- **Source-first development**: every library exports a custom `@orven/source` condition that points
  to `src/*.ts`. TypeScript (`customConditions`), Vitest, Vite and `tsx` resolve it, so typecheck,
  lint, tests and dev mode work without building dependencies first. Only `build` produces `dist/`,
  which is what published packages and the production image use.
- Shared configuration (tsconfig bases, ESLint flat config, Vitest presets) lives in the private
  `@orven/config` package.

## Consequences

- `pnpm install && pnpm test` works on a fresh clone without a prior build.
- Because consumers type-check dependency sources with their own compiler options, all packages
  share one strict tsconfig base. That is intentional.
- Turborepo's strict environment mode means a task only sees the variables listed in `turbo.json`.
  A new variable must be added there, otherwise it is silently missing.

## Alternatives considered

- **Nx**: more features (generators, module boundary rules), but heavier and more opinionated. Our
  boundary rules are a small script (ADR 0003).
- **npm/yarn workspaces**: flat hoisting hides undeclared dependencies.
- **TypeScript project references for dev**: they need builds or `tsc -b` watch mode. The source
  condition is simpler and faster.
