# OrvenCMS audit: architecture, security and production readiness

This audit reviews `main` at commit `e357133b4aaa307f86545b62c8335c4d8bcb8b85`, the squash merge of PR #1. It was carried out on 2026-12-11. It is an audit only: no application code, migration or dependency was changed.

## Verdicts

|                      | Verdict                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| Architecture         | **SOUND WITH REQUIRED IMPROVEMENTS**                                                             |
| Security             | **BLOCKING ISSUES FOUND**                                                                        |
| Production readiness | **NOT READY FOR PRODUCTION** (fine for evaluation and a closed pilot without confidential media) |

There are 86 distinct findings: 0 Critical, 6 High, 30 Medium, 39 Low and 11 Informational. These counts follow the independent review: DB-01 went from High to Medium, and ARC-01 and OPS-06 from Medium to Low. The six High findings are:

- **SEC-01:** cross-tenant account takeover through account linking.
- **DB-02:** a dropped database connection crashes the server.
- **OPS-01:** the compose template and upgrade docs pull an image name nobody owns on Docker Hub.
- **ADM-01:** users with brand- or location-scoped roles cannot use the admin.
- **GAS-01:** brands and locations cannot be edited.
- **GAS-02:** dishes have no publish permission, so editors can publish them.

## Documents

| Document                                                         | Covers                                                                                                                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [`FINDINGS_REGISTER.md`](FINDINGS_REGISTER.md)                   | Every finding, with severity, location, evidence, impact, fix, release-blocker flag and its ID from the earlier PR #1 review.                |
| [`REMEDIATION_ROADMAP.md`](REMEDIATION_ROADMAP.md)               | Prioritized work packages with dependencies and blocker flags. Needs the owner's approval.                                                   |
| [`ARCHITECTURE_AUDIT.md`](ARCHITECTURE_AUDIT.md)                 | §3 architecture, §8 plugins and isolation models, §10 API and SDK, §14 comparison with Payload, Strapi and Marble, §16 strategic assessment. |
| [`SECURITY_AUDIT.md`](SECURITY_AUDIT.md)                         | §4 tenancy and authorization, §5 authentication and sessions, and the security-relevant parts of §7 and §12.                                 |
| [`CONTENT_ENGINE_AUDIT.md`](CONTENT_ENGINE_AUDIT.md)             | §6 content engine and gastronomy domain, §11 admin UI.                                                                                       |
| [`DATABASE_AUDIT.md`](DATABASE_AUDIT.md)                         | §9 database and data integrity, §7 media and storage, including a backward-compatible design for private media.                              |
| [`PRODUCTION_READINESS_AUDIT.md`](PRODUCTION_READINESS_AUDIT.md) | §12 Docker, reliability and CI/CD, §13 performance and benchmark plan, validation results.                                                   |
| [`INDEPENDENT_REVIEW.md`](INDEPENDENT_REVIEW.md)                 | Independent challenge of this audit by the Orven-PR-Reviewer agent (verdict: ACCEPT WITH CHANGES, applied).                                  |
| [`EVIDENCE.md`](EVIDENCE.md)                                     | Probe scripts behind the reproduced findings (documentation only, not built or run by the repository tooling).                               |

## Method in brief

- **Six area reviews ran in parallel**, each read-only:
  - architecture, API, SDK and plugins
  - tenancy, authentication and sessions
  - content, gastronomy and admin
  - database, media and storage
  - production readiness and performance
  - external research on other CMSs
- **Probes ran outside the repository.** Two kinds:
  - against `createApi` using in-memory repositories
  - against a scratch PostgreSQL 16 database, created as `audit_*` and dropped afterwards
- **Repository suites run on `e357133`:**
  - `pnpm check`: 75 of 75 tasks passed
  - `pnpm test:integration`: 76 tests passed
  - `pnpm test:e2e`: 2 tests passed
  - `pnpm audit`: 0 known vulnerabilities
- **Every High finding was re-checked in the code** by the lead auditor during consolidation. These are marked `V` in the register.
- **Limits:**
  - No load test, Docker build or penetration test was run.
  - The GitHub repository settings, apart from the default branch, were not inspected.

  Each report ends with a "Not fully inspected" section.
