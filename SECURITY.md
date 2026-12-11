# Security Policy

## Supported versions

OrvenCMS is pre-1.0. Only the latest commit on `main` receives security fixes.

## Reporting a vulnerability

**Please do not open public issues for security problems.**

Report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)
("Report a vulnerability" on the repository's **Security** tab). Include:

- affected component and version or commit,
- steps to reproduce or a proof of concept,
- the impact you expect (for example, cross-tenant data access).

We aim to acknowledge reports within 3 working days and to agree on a disclosure timeline with you.
We credit reporters unless you prefer to stay anonymous.

## Security model (summary)

- **Authentication** is delegated to an OpenID Connect provider. Tokens are verified against the
  provider's JWKS, including issuer, audience and expiry. The local HS256 mode is for development and
  is refused in production unless explicitly enabled.
- **Authorization** is role-based and scoped (organization, brand, location), enforced on the server
  in the domain service layer.
- **Membership** is never established by email address equality. Accounts join an organization only
  as new local accounts created with their first role, through trusted provisioning by user ID that
  needs an explicit platform grant, or through the operator CLI. Creating organizations needs the
  platform permission `platform:create-organization`; no organization role implies a platform
  permission (ADR 0014).
- **Container images**: no official image is published. The self-hosted template builds the image
  from the checkout, and every base image is pinned by digest (ADR 0016).
- **Tenant isolation** is enforced in the service layer and by composite foreign keys in PostgreSQL.
  Requests for another tenant's resources return 404.
- **Plugins are not sandboxed.** They run in-process with full privileges. Install only plugins you
  trust as much as OrvenCMS itself (see ADR 0008).
- Responses include standard security headers. Request bodies are limited in size, and logs redact
  tokens, passwords and authorization headers.

## Known gaps

- No PostgreSQL row-level security yet (planned as defense in depth).
- No rate limiting built in. Put a reverse proxy or API gateway with rate limits in front.
- No audit log yet.
