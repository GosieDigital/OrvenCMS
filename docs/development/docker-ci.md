# Docker image CI (P3-03b)

The workflow `.github/workflows/docker.yml`, job **`Docker image (build, smoke, scan)`**, verifies the
production image itself. Unit, integration and E2E tests run the application from source. They do
not exercise the Dockerfile's `pnpm deploy` output, the hardened compose settings or the start order.
This job does.

Owner decisions: D3 (required check and release blocker), D4 (image sources), D15 (vulnerability
policy). Finding: OPS-02.

## When it runs

- On every pull request and on every push to `main`.
- Weekly on `main` (Monday 05:17 UTC). New advisories and expiring exceptions then fail the job
  even when no code changes.
- Manually, through `workflow_dispatch`.

## Stages

1. **Verify mirror digests**: the mirrored base images (below) must carry the same digests as the
   canonical pins in `infrastructure/docker/Dockerfile` and the compose template.
2. **Validate image exceptions**: runs `scripts/check-image-exceptions.mjs` (D15, below) and
   generates the Trivy ignore file.
3. **Build**:
   - target `linux/amd64`, with BuildKit pinned by digest;
   - `--sbom=true --provenance=mode=max` (SPDX SBOM and SLSA v1 provenance, which records the build
     arguments, the git revision and the secret **ids**, never secret values);
   - OCI labels `org.opencontainers.image.revision` and `.source`;
   - **no push** to any registry (ADR 0016).
4. **Smoke test** (`infrastructure/docker/smoke-test.mjs`). It starts the self-hosted compose
   template with secrets generated per run (a 0600 file; secrets are never printed) and checks:
   - the image has no npm, npx, corepack or yarn (OPS-07), and its user is `node`;
   - `compose config` renders, and `up --wait` succeeds: postgres healthy, migrate exits 0, server
     ready;
   - the server container is read-only, has all capabilities dropped and sets
     `no-new-privileges`;
   - a second `migrate` run reports "up to date";
   - `/health` and `/health/ready` return 200; `/admin/` returns 200 with a strict CSP; API
     responses carry `nosniff` and HSTS;
   - setup without the setup token answers 401; with it, 201 and then 409 (setup cannot be
     reopened);
   - login returns a `__Host-` session cookie; the organization is listed; a media upload is
     served back byte for byte;
   - database outage: readiness answers 503 while liveness stays 200, and readiness recovers to 200
     without a server restart;
   - server restart: the organization and the media file are still there;
   - SIGTERM: the server exits with code 0;
   - no generated secret (database password, preview secret, setup token, admin password) appears
     in any container log.

   The stack is always removed (`down --volumes`). On failure, the logs are printed with the
   secrets masked.

5. **Vulnerability gate** (D15):
   - Trivy, pinned by digest, scans the saved image tarball, so the Docker socket is not mounted.
   - The job **fails on fixable HIGH and CRITICAL findings** that no exception covers.
   - A scanner error (for example the vulnerability database cannot be downloaded) also fails the
     job.
   - So does a scan that detects too few packages (fewer than 10 Alpine or 25 Node.js packages; on
     2026-12-12 there were 19 and 38). A broken detector would otherwise report "0
     vulnerabilities". Raise the floors when the image grows, and lower them only in a reviewed
     change that explains why.
   - A full JSON report covering all severities, unfixed findings and suppressed findings is
     archived.
6. **Artifacts** (`docker-image-evidence`, kept 30 days), uploaded even when an earlier step fails:
   - `sbom.spdx.json`, `provenance.json`, `build-metadata.json`;
   - `trivy-report.json`, `trivyignore.yaml`.

Run the smoke test locally against any locally built tag:

```bash
docker build -f infrastructure/docker/Dockerfile -t orven-server:local .
ORVEN_SMOKE_IMAGE=orven-server:local node infrastructure/docker/smoke-test.mjs
```

## Image sources (D4)

**Decision:** use Google's Docker Hub mirror, `mirror.gcr.io`, with the same digests. Two options
were assessed:

| Option                               | Reproducibility     | CI reliability                                                                   | Credential exposure                                                                                                        |
| ------------------------------------ | ------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Authenticated Docker Hub             | Digest-pinned: same | Good: authenticated rate limits                                                  | A Docker Hub token as a repository secret. Not available to fork PRs, so those fall back to anonymous pulls and their 429s |
| `mirror.gcr.io` with the same digest | Digest-pinned: same | Good: no Docker Hub rate limit (verified locally, where Docker Hub answered 429) | None                                                                                                                       |

A digest is the hash of the image content, so a mirror cannot substitute other content without the
pull failing. Its only extra risk is availability.

**Fallback:** if the mirror becomes unavailable, switch the job to an authenticated Docker Hub login
with a read-only token (`docker/login-action`, SHA-pinned). The digests stay the same.

Images used by the job, all pinned by digest in the workflow's `env`:

| Variable                    | Purpose                                                                |
| --------------------------- | ---------------------------------------------------------------------- |
| `NODE_IMAGE`                | Base image (same digest as the Dockerfile's `ARG NODE_IMAGE`)          |
| `POSTGRES_IMAGE`            | Database for the smoke test (same digest as the compose template)      |
| `DOCKERFILE_FRONTEND_IMAGE` | Dockerfile frontend (same digest as the Dockerfile's `# syntax=` line) |
| `BUILDKIT_IMAGE`            | BuildKit daemon used by `docker buildx` (docker-container driver)      |
| `TRIVY_IMAGE`               | Vulnerability scanner                                                  |

`pnpm check:images` fails on any of these, any compose or Dockerfile image, or the `# syntax=`
directive if it is not pinned by digest.

Not pinned: the Trivy vulnerability database (`mirror.gcr.io/aquasec/trivy-db:2`). It must be
current to be useful.

**Updating a pin:**

1. Pull the new tag.
2. Read its digest (`docker buildx imagetools inspect <ref>`).
3. Update both the canonical reference and the workflow variable in the same pull request.

## Vulnerability policy and exceptions (D15)

**Scope:** Trivy's image scan reports the packages present in the **final image filesystem**
(layers applied, deleted files removed). Files that an earlier layer contains and a later layer
deletes are not reported. That applies to npm, which the base image ships and the runtime stage
deletes (P3-03a): its files remain in the base layer, so scanners that inspect every layer
separately may still list them. The gate makes no claim about those historical layer contents.
The vulnerabilities of the Node base image as a whole (with npm) are a separate measurement. On
2026-12-12 there were 35 fixable HIGH/CRITICAL findings, all in npm's bundled packages.

**Exceptions:** accepted findings live in
[`infrastructure/docker/image-exceptions.json`](../../infrastructure/docker/image-exceptions.json).

Each entry needs:

- `id`: the CVE or GHSA identifier;
- `purl`: the affected package URL with its version (`pkg:type/name@version`). The exception applies
  only to that package version, not to the same id elsewhere or in a later version;
- `image`;
- `reason`;
- `owner`: who is responsible;
- `expires`: YYYY-MM-DD, at most 180 days ahead.

`pnpm check:image-exceptions` (in `pnpm check`, the CI quality job and this job) fails if an entry
is expired, incomplete, duplicated, has unknown fields or reaches past 180 days. Trivy also ignores
an entry after its `expired_at` date. Permanent or undocumented suppressions are therefore not
possible.

Add an exception only through a reviewed pull request, and never just to turn a build green. The
preferred fix is always to update the base image or dependency.

## Required check and releases (D3)

- **Merges:** `Docker image (build, smoke, scan)` is listed in `.github/rulesets/main.json`. It
  becomes a required check only once the owner applies the ruleset in GitHub settings; see
  `docs/operations/repository-settings.md`, which also lists the read-back command that proves it.
  Until then it is not required, and nothing should claim otherwise.
- **Releases:** there is no release workflow yet. Until one exists, release a commit only if this
  job passed on that exact commit. A future release workflow must depend on this job.
