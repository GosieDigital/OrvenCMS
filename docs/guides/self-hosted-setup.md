# Self-hosted installation and setup

This guide installs OrvenCMS on your own server and walks through the first-run setup wizard. For
container details (image, compose template, upgrades and backups), see
[Docker deployment](docker-deployment.md).

## 1. Requirements

- PostgreSQL 16. The application role needs `CREATE` privileges on its own database (for migrations).
- Node.js ≥ 22.12, or Docker.
- HTTPS in front of OrvenCMS for anything but local testing. Session cookies are `Secure` in
  production.

## 2. Configure

Set these environment variables (full list: [Configuration reference](#configuration-reference)):

```bash
NODE_ENV=production
ORVEN_DEPLOYMENT_MODE=self-hosted
DATABASE_URL=postgres://orven:<password>@db:5432/orven
ORVEN_PREVIEW_SECRET=<random, at least 32 characters>
ORVEN_PUBLIC_URL=https://cms.example.com
ORVEN_HOST=0.0.0.0
# Recommended when the server is reachable before setup is finished:
ORVEN_SETUP_TOKEN=<random, at least 16 characters>
```

Generate secrets with a CSPRNG, for example:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

OrvenCMS has **no default credentials and no built-in secrets**. Startup fails with a list of all
problems if a required value is missing or insecure, for example a missing `ORVEN_DEPLOYMENT_MODE`
or `ORVEN_COOKIE_SECURE=false` in production.

## 3. Migrate and start

```bash
pnpm --filter @orven/server db:migrate:prod   # or the one-shot "migrate" container
pnpm --filter @orven/server start
```

`GET /health/ready` returns 503 until the database is reachable **and** every migration has been
applied.

## 4. Run the setup wizard

Open `https://cms.example.com/admin/`. While no installation exists, the admin shows the setup
wizard:

1. **Administrator**: name, email and a password of at least 12 characters. Passphrases are
   encouraged. Passwords that contain your name or email, or that have fewer than 5 distinct
   characters, are rejected.
2. **Organization**: name and URL slug.
3. **Brand** (optional) and **Location** (optional, with address).
4. **Default locale** and **time zone**.
5. **Setup token**, if `ORVEN_SETUP_TOKEN` is configured. In production (`NODE_ENV=production`)
   setup refuses to run until it is configured.

Submitting the wizard creates everything in **one transaction** and signs you in. Setup is then
closed permanently. Concurrent submissions cannot create two administrators: one succeeds, the
others get `409 Conflict`.

You can also complete setup over the API (`POST /v1/setup`; see the OpenAPI document at
`/openapi.json`).

## 5. Invite your team

Go to **Members** in the admin. Add people with a role at a scope:

| Role      | Typical scope               | Can                                                                               |
| --------- | --------------------------- | --------------------------------------------------------------------------------- |
| `owner`   | organization                | everything, including deleting the organization                                   |
| `admin`   | organization                | everything except deleting the organization                                       |
| `manager` | brand or location           | manage and publish content and dishes, locations and members below their scope    |
| `editor`  | organization/brand/location | create and edit content and dishes, but not publish (dish edits stay unpublished) |
| `viewer`  | any                         | read only                                                                         |

Nobody can grant a role with more permissions than they hold themselves.

How someone becomes a member
([ADR 0014](../architecture/decisions/0014-organization-creation-and-membership.md)):

- **New person**: enter their email, a display name and an initial password. A new local account
  is created together with its role. Only owners and admins can do this. If the address already
  belongs to an account, the request is refused: it is never linked by email.
- **Existing member** (another role or scope): enter their email or user ID.
- **Existing account that is not a member yet** (for example someone from another organization, or
  an identity-provider user): an email address is not enough. The installation operator provisions
  them by user ID, with the CLI (below) or as a user holding the platform permission
  `platform:provision-membership`. Invitations that the person accepts are planned.

**Platform permissions** are separate from organization roles and are never implied by them:
`platform:create-organization` (create more organizations) and `platform:provision-membership`
(add an existing account to any organization by user ID). The setup administrator holds both.
Installations upgraded from an earlier version grant both to the user who completed setup.

## 6. Lost access: recovery

Recovery uses the operator CLI on the server, which has database access. It **does not reopen
setup**:

```bash
# Inspect installation and organizations
pnpm --filter @orven/server admin:prod status
# New password for an existing account; ends all of its sessions
pnpm --filter @orven/server admin:prod reset-password --email admin@example.com
# Make an existing account owner (find its user ID first)
pnpm --filter @orven/server admin:prod find-users --email someone@example.com
pnpm --filter @orven/server admin:prod grant-owner --user-id <user-id> --organization <organization-id>
# Make a new person owner (creates a local account; refused if the address is already used)
pnpm --filter @orven/server admin:prod grant-owner --email new@example.com --name "New Admin" \
  --organization <organization-id>
# Platform permissions (status lists who holds them)
pnpm --filter @orven/server admin:prod platform-grant --user-id <user-id> \
  --permission platform:create-organization
pnpm --filter @orven/server admin:prod platform-revoke --user-id <user-id> \
  --permission platform:provision-membership
```

In a container: `docker compose run --rm orven node dist/cli/admin.js <command> …`. Passwords are
read from a hidden prompt, or from stdin when piped
(`printf '%s\n' "$PASSWORD" | … reset-password …`). They are never passed as arguments.

## Configuration reference

| Variable                                                          | Default              | Description                                                                                                                                                                                  |
| ----------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORVEN_DEPLOYMENT_MODE`                                           | — (required)         | `self-hosted` or `cloud`. Never guessed.                                                                                                                                                     |
| `DATABASE_URL`                                                    | — (required)         | PostgreSQL connection string.                                                                                                                                                                |
| `ORVEN_PREVIEW_SECRET`                                            | — (required)         | HMAC secret (≥ 32 chars) for preview links.                                                                                                                                                  |
| `ORVEN_PUBLIC_URL`                                                | —                    | Public base URL for preview and media links.                                                                                                                                                 |
| `ORVEN_HOST` / `ORVEN_PORT`                                       | `127.0.0.1` / `3000` | Listen address.                                                                                                                                                                              |
| `ORVEN_SETUP_TOKEN`                                               | —                    | Token the setup wizard must present (≥ 16 chars). Required for setup in production.                                                                                                          |
| `ORVEN_COOKIE_SECURE`                                             | `true` in production | `Secure` + `__Host-` session cookie.                                                                                                                                                         |
| `ORVEN_SESSION_IDLE_MINUTES`                                      | `120`                | Idle timeout.                                                                                                                                                                                |
| `ORVEN_SESSION_ABSOLUTE_HOURS`                                    | `168`                | Absolute session lifetime.                                                                                                                                                                   |
| `ORVEN_PREVIEW_TTL_MINUTES`                                       | `30`                 | Lifetime of preview links.                                                                                                                                                                   |
| `ORVEN_TRUSTED_PROXIES`                                           | empty (none)         | Reverse proxies (IPs or CIDR ranges) whose `X-Forwarded-For` is read for client IPs. See [ADR 0018](../architecture/decisions/0018-trusted-proxies.md). `ORVEN_TRUST_PROXY=true` is refused. |
| `ORVEN_RATE_LIMIT_STORE`                                          | `postgres`           | Where sign-in limits are counted (shared by all instances). `memory` is refused in production.                                                                                               |
| `ORVEN_MEDIA_DIR`                                                 | `./data/media`       | Upload directory (local storage).                                                                                                                                                            |
| `ORVEN_ADMIN_DIR`                                                 | —                    | Built admin SPA, served at `/admin`. Set in the Docker image.                                                                                                                                |
| `ORVEN_AUTH_MODE`                                                 | `none` (self-hosted) | Bearer tokens for API clients: `oidc`, `local` (development) or `none`.                                                                                                                      |
| `ORVEN_OIDC_ISSUER`, `ORVEN_OIDC_JWKS_URI`, `ORVEN_AUTH_AUDIENCE` | —                    | OIDC bearer tokens.                                                                                                                                                                          |
| `ORVEN_CORS_ORIGINS`                                              | —                    | Comma-separated origins for browser API clients that use bearer tokens.                                                                                                                      |
| `ORVEN_AUTO_MIGRATE`                                              | `false`              | Migrate on startup. Prefer the one-shot migration job.                                                                                                                                       |
| `ORVEN_LOG_LEVEL`                                                 | `info`               | `fatal`…`trace`.                                                                                                                                                                             |
| `ORVEN_DATABASE_POOL_MAX`                                         | `10`                 | Connection pool size.                                                                                                                                                                        |
| `ORVEN_DATABASE_CONNECT_TIMEOUT_MS`                               | `5000`               | Give up waiting for a database connection (requests then get 503).                                                                                                                           |
| `ORVEN_DATABASE_IDLE_TIMEOUT_MS`                                  | `30000`              | Close pooled connections idle this long.                                                                                                                                                     |
| `ORVEN_DATABASE_STATEMENT_TIMEOUT_MS`                             | `30000`              | PostgreSQL `statement_timeout`.                                                                                                                                                              |
| `ORVEN_DATABASE_LOCK_TIMEOUT_MS`                                  | `10000`              | PostgreSQL `lock_timeout`.                                                                                                                                                                   |
| `ORVEN_DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS`                   | `60000`              | PostgreSQL `idle_in_transaction_session_timeout`.                                                                                                                                            |
| `ORVEN_DATABASE_STARTUP_ATTEMPTS`                                 | `5`                  | Connection attempts at start-up (exponential backoff, max 8 s apart).                                                                                                                        |
| `ORVEN_SHUTDOWN_TIMEOUT_MS`                                       | `25000`              | Force exit if graceful shutdown takes longer.                                                                                                                                                |

## Self-hosted vs. cloud

|                     | Self-hosted                                          | Cloud                                                                                                              |
| ------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| First administrator | Setup wizard                                         | Provisioned by the cloud control plane                                                                             |
| Login               | Email + password, server-side sessions               | Cloud identity provider (OIDC)                                                                                     |
| `ORVEN_AUTH_MODE`   | `none`, `oidc` or `local` (dev)                      | `oidc` (required)                                                                                                  |
| Password recovery   | Operator CLI                                         | Through the identity provider                                                                                      |
| Organizations       | From setup; more with `platform:create-organization` | Provisioned through the provisioning contract (_Prepared_); nobody holds `platform:create-organization` by default |

See also [Admin authentication](admin-authentication.md) and
[ADR 0010](../architecture/decisions/0010-setup-and-admin-authentication.md).
