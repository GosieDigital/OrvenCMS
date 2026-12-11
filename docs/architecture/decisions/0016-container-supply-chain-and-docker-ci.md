# 0016 – Container supply chain and Docker CI

- Status: Accepted
- Date: 2026-12-11
- Extends: [0012](0012-container-image-and-migrations.md)
- Resolves: owner decision D6 of the production readiness audit (`docs/audits/`), finding OPS-01;
  sets the requirements for OPS-02 (roadmap WP-5.1)

## Context

The self-hosted compose template defaulted to the `server` image with the `latest` tag in the
`orvencms` Docker Hub namespace (audit finding OPS-01 quotes the exact reference), and the docs
told operators to `docker compose pull` on upgrade. The project does not own the
`orvencms` Docker Hub namespace and publishes no image anywhere. Whoever controls that name would
control the image that runs migrations with full database access and receives every secret in
`orven.env`. Base images were referenced by floating tags (`node:22-alpine`, `postgres:16-alpine`,
`minio/minio:latest`), so builds were neither reproducible nor protected against a re-pointed tag.

CI did not build the image or run the compose stack, so the documented deployment was verified by
hand only (OPS-02).

## Decision

### No published image until the project controls a registry

- OrvenCMS publishes **no official container image**. Documentation and templates must not name an
  image in a registry namespace whose ownership by the project has not been verified and recorded
  in this ADR. Today there is none.
- The self-hosted template **builds the image from the repository checkout**:
  `image: ${ORVEN_IMAGE:-orven-server:local}`, `build:` pointing at
  `infrastructure/docker/Dockerfile`, and `pull_policy: build`. Compose never tries a registry for
  the server image, even if an image with that name exists somewhere.
- Upgrades are `git pull` (or checking out a release tag), `docker compose build`, then
  `docker compose up -d`. Rollback is re-tagging a previous local build (see
  `docs/guides/docker-deployment.md`).
- When the project later publishes images, this ADR gets an amendment that records the registry,
  how ownership was verified, signing (e.g. cosign keyless with GitHub OIDC), SBOM/provenance
  attestations, and that templates reference images by digest.

### Pinned base images

- Every base and service image is pinned by **tag and sha256 digest**, e.g.
  `node:22.23.5-alpine3.25@sha256:…` (Dockerfile `ARG NODE_IMAGE`) and
  `postgres:16.16-alpine3.25@sha256:…` (templates, development compose, CI services).
- The tag documents the version; the digest makes the build reproducible and fails if the tag is
  re-pointed.
- Images whose source cannot be verified are not used. The development MinIO service
  (`minio/minio:latest`) was removed for this reason; the S3 conformance suite takes any
  S3-compatible endpoint the developer provides.
- **Upgrade path**: update the tag and digest together in one change (the digest of the multi-arch
  index, from `docker buildx imagetools inspect <image>:<tag>`), run the full validation including
  the compose smoke test, and note the change in the commit. Automated update PRs (Renovate or
  Dependabot with digest pinning) are recommended once the repository is configured for them.

### Guard

`scripts/check-image-references.mjs` (`pnpm check:images`, part of `pnpm check` and the CI quality
job) fails when a tracked file references the unowned namespace, uses an image without a digest, or
uses the `latest` tag. It also checks `${VAR:-default}` fallbacks. Locally built `orven-server:*`
tags and Dockerfile stage names are allowed. Historical audit records are excluded.

### Image properties (unchanged from ADR 0012, now required)

- Runs as the non-root `node` user (uid 1000).
- No secrets in any layer: the build-time CA bundle is a BuildKit secret mount, runtime
  configuration comes from the environment (`env_file`) only. `docker history` must show no secret.
- Persistent data in named volumes: `postgres-data` for the database, `media` for uploads.
- Read-only root filesystem, `cap_drop: [ALL]`, `no-new-privileges`, a `tmpfs` for `/tmp`.

### Docker CI is a release blocker (decision D6)

A CI job that builds and runs the production stack is **mandatory before a production release**
and required on every pull request once it exists. It must:

1. Build the production image from `infrastructure/docker/Dockerfile` without any extra build
   secrets (cold build, as an operator would), at least for `linux/amd64`; `linux/arm64` before
   images are published.
2. Fail if `pnpm check:images` fails.
3. Start `templates/self-hosted/docker-compose.yml` with freshly generated secrets and
   `docker compose up --wait`.
4. Check that the `migrate` job exits 0 and applies every migration in the repository.
5. Check `/health` (200) and `/health/ready` (200 with the database up).
6. Run first-run setup through the API (201), check that a second setup is refused (409) and that
   the setup administrator holds the platform grants (ADR 0014).
7. Stop PostgreSQL, check that `/health/ready` returns 503 and the server keeps running, start it
   again and check that readiness recovers (DB-02).
8. Inspect the image: non-root user, no secrets in `docker history`.
9. `docker compose down -v`.

Implementation is roadmap WP-5.1 (_Not yet implemented_). Until it exists, every change to the
Dockerfile, templates or migrations must be validated manually with these steps and the result
recorded in the pull request.

## Consequences

- Operators need a git checkout and a build step; there is no "pull and run". This is slower but
  removes the dependency on a registry the project does not control.
- Base image updates are explicit commits, so security patches to Node or Alpine need a maintainer
  action (or automated update PRs).
- Registering the `orvencms` namespace defensively is still recommended, but it is an owner action
  and is not assumed by any file in the repository.

## Alternatives considered

- **Publish to GitHub Container Registry now**: the repository owner controls `ghcr.io/<owner>`,
  but publishing needs a release workflow, signing and a decision on supported architectures.
  Deferred to the amendment described above.
- **`pull_policy: never`**: forces a manual `docker build` with the right tag first; easy to get
  wrong. `pull_policy: build` builds automatically. Rejected.
- **Pin by tag only**: tags can be re-pointed. Rejected.
