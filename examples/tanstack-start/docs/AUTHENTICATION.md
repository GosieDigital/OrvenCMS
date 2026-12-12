# Authentication

What OrvenCMS offers, what this example uses, and what it does not do. Sources: ADR 0007 and
ADR 0010 in `docs/architecture/decisions/`, `packages/auth`, `packages/permissions`,
`apps/server/src/config.ts`, `packages/sdk/src/client.ts`.

## What OrvenCMS offers

| Mechanism             | How                                                                                                                                               | Who it is for             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| OIDC bearer tokens    | `ORVEN_AUTH_MODE=oidc`: the API checks access tokens against the provider's JWKS                                                                  | Production, any client    |
| Local bearer tokens   | `ORVEN_AUTH_MODE=local`: HS256 tokens signed with `ORVEN_LOCAL_AUTH_SECRET`, minted by `pnpm --filter @orven/server token` (default lifetime 8 h) | Development and tests     |
| Local cookie sessions | `auth.login/logout/session` with a password, plus a CSRF header on unsafe requests                                                                | The self-hosted admin app |

There are no API keys, service accounts or delivery tokens yet. The delivery API
(`/delivery/v1/*`) needs no credentials and returns published content only.

**Authorization** is always on the server. A token's user has memberships with roles
(owner, admin, editor, viewer). Each role grants permissions such as `content:update`,
`content:publish` and `media:write`. The API answers:

- **401** for a missing, invalid or expired token;
- **404** for an organization the user is not a member of (membership is not revealed);
- **403** for a member without the permission.

`access(organizationId)` returns the caller's roles and permissions for one organization.

## What this example uses

Connected mode authenticates **the showcase server**, not the person in the browser:

- `ORVEN_TOKEN` is a bearer token in the server's environment. The SDK client reads it through
  a function at request time (`token: () => config.token`). It never enters a response, a
  query cache, a log line or the client bundle.
- Every server function call runs as that token's user. The shell shows that user
  (`auth.session()`) and the permissions from `access()`.
- Buttons for actions the token cannot perform are disabled. That is convenience only: the
  OrvenCMS API checks every request, and a 403 is shown as "Not saved" with the server's reason.
- Organization switching is checked twice: the cookie is accepted only for organizations in
  `organizations.list()`, and the API rejects non-members anyway.
- When the token expires or is revoked, every request fails with 401. Pages show "The OrvenCMS
  server rejected the configured token. Check ORVEN_TOKEN on the server." There is no refresh
  flow: restart the showcase with a new token.

## What it does not do

- **No sign-in for visitors.** Anyone who can open the showcase acts with the token's
  permissions. Run it on localhost or a trusted network only, with a least-privilege token
  (an editor in one organization, not an owner).
- **No per-user identity.** Content is created as the token's user, whoever clicks.
- **No cookie sessions.** The SDK supports them, but using them would mean a login screen and
  per-user session handling in this server. That is the natural next step for a multi-user
  deployment (see `ROADMAP.md`).

## Choosing a token

| Situation         | Token                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------- |
| Local development | `pnpm --filter @orven/server token --sub <user> --expires 8h` against a local-auth server |
| Shared staging    | An OIDC access token for a dedicated editor account                                       |
| Production        | Not recommended for this example: it has no visitor authentication                        |
