# 0020 – Users list and revoke their own sessions

- Status: Proposed (Phase 3A.2, U2). Not implemented. Needs owner approval before any code.
- Date: 2026-12-12
- Related: [0010](0010-setup-and-admin-authentication.md) (sessions, password change), the
  TanStack Start showcase's security backlog (`examples/tanstack-start/docs/SECURITY-BACKLOG.md`,
  added with the showcase's Phase 3A.2 work, PR #53; "Session-token replay" and "No user session
  management")

## Context

Self-hosted sign-in creates a server-side session (`sessions` table: `id`, `user_id`,
`token_hash`, `csrf_token`, `created_at`, `last_seen_at`, `idle_expires_at`, `expires_at`,
`user_agent`). The cookie carries a random token; only its SHA-256 hash is stored. Sessions end
by sign-out (the current one), by expiry (idle 120 minutes, absolute 168 hours by default), or by
a password change, which ends every other session of the user.

A user cannot see where they are signed in, and cannot end one other session without changing
their password. If a session token is stolen (a compromised browser, or a compromised
backend-for-frontend server such as the showcase, which holds the token by design), it stays
usable until it expires, up to 7 days by default, unless the user happens to change their
password.

This ADR does not stop replay by whoever controls a BFF server: that server holds the credential.
It shortens the window from "until it expires" to "until the user notices", and gives the user a
way to act on it.

## Decision (proposed)

Three endpoints, for the signed-in user's own sessions only. They are user-scoped, not
organization-scoped: a session belongs to a user, never to a tenant.

| Method and path                 | Effect                                                                 |
| ------------------------------- | ---------------------------------------------------------------------- |
| `GET /v1/auth/sessions`         | `{ data: SessionSummary[] }`, newest `last_seen_at` first, at most 100 |
| `DELETE /v1/auth/sessions/{id}` | ends that session; 204                                                 |
| `DELETE /v1/auth/sessions`      | ends every session of the user except the current one; 204             |

`SessionSummary` (OpenAPI component `SessionSummary`):

| Field               | Type            | Notes                                                                                                           |
| ------------------- | --------------- | --------------------------------------------------------------------------------------------------------------- |
| `id`                | string (UUIDv7) | the row id, never the token or its hash                                                                         |
| `current`           | boolean         | the session that made this request                                                                              |
| `createdAt`         | ISO-8601 UTC    |                                                                                                                 |
| `lastSeenAt`        | ISO-8601 UTC    | updated at most once a minute (existing touch throttle)                                                         |
| `idleExpiresAt`     | ISO-8601 UTC    |                                                                                                                 |
| `absoluteExpiresAt` | ISO-8601 UTC    | absolute deadline. Named as in ADR 0021, where `expiresAt` means the earlier of the idle and absolute deadlines |
| `userAgent`         | string or null  | as stored at sign-in (already truncated to 300 characters)                                                      |

Never returned: `token`, `tokenHash`, `csrfToken`, any other user's data. No IP address: the
`sessions` table does not store one, and starting to store IPs is a separate privacy decision.

Rules:

1. **Session authentication only.** These endpoints need a cookie session (`authMethod:
session`). Bearer and cloud identities have no session rows; they get 403 (`ForbiddenError`).
2. **Ownership in the query.** The repository deletes with `WHERE id = $1 AND user_id = $2` and
   reports whether a row was deleted. Another user's session id gives 404, the same as an unknown
   id, so ids cannot be probed across users. Expired sessions are not listed.
3. **Unsafe requests need CSRF** (`X-Orven-CSRF`), as every cookie-authenticated unsafe request
   does (rule 7 in `CLAUDE.md`).
4. **Revocation is immediate.** `authenticate` reads the row on every request and there is no
   session cache, so the next request with a revoked token fails with 401.
5. **Ending the current session** through `DELETE /v1/auth/sessions/{id}` behaves like
   sign-out: the row is deleted and the cookie is cleared.
6. **Known devices.** A stolen cookie jar also holds the OrvenCMS known-device cookie
   (`orven_device`, 30 days), which exempts its holder from the account lock for up to 5 wrong
   passwords. Ending sessions alone leaves it valid; today only a password change clears a
   user's devices. "Sign out other sessions" therefore also revokes the user's other known
   devices (all except the one that made the request, if any), and the list shows the number of
   known devices with a "forget other devices" action. Revoking one session does not touch
   devices.
7. **Event.** Each revocation publishes `auth.session.revoked` (`{ userId, sessionId, by:
'user' }`) on the event bus, so an audit log can record it later. No token data in events or
   logs. The accounts service has no event-bus dependency today; this adds one.

Ports and packages (ADR 0003 boundaries unchanged):

- `@orven/accounts`: `SessionRepository.listForUser(userId, now, limit)` and
  `deleteOwned(userId, sessionId): Promise<boolean>`; service methods `listSessions(current)`,
  `revokeSession(current, id)`, `revokeOtherSessions(current)` (the last reuses `deleteForUser`).
- `@orven/database`: the two repository methods; no migration (the columns exist).
- `@orven/api`: routes and schemas; `openapi.json` updated.
- `@orven/sdk`: `auth.sessions.list()`, `auth.sessions.revoke(id)`,
  `auth.sessions.revokeOthers()`.

Showcase (after this lands upstream): a "Signed-in sessions" page through the BFF. The browser
sees only the summary above; the BFF never forwards tokens to it.

## Security considerations

- **A thief can use it too.** Whoever holds a stolen session can list the user's sessions and end
  the real user's. That is no new power: they could already act as the user. The real user signs
  in again and ends the thief's session; a password change also ends every other session, and is
  the stronger remedy because it needs the current password. Open question for the owner: should
  `DELETE /v1/auth/sessions` (all others) require the current password? Proposed answer: no, so
  that a user who suspects theft can act quickly; password change stays available.
- **Information exposure.** User agents and times of the user's own sessions only. Nothing
  cross-user, nothing secret.
- **Enumeration.** 404 for foreign and unknown ids alike; ids are UUIDv7 (time-ordered, not
  secret, and useless without the user's own session).
- **Compromised BFF.** Not solved here (see Context). The showcase backlog records it.

## Tests required before merge

- Lists only the caller's sessions; another user's sessions never appear.
- Response JSON never contains the token, its hash or the CSRF token (schema test and a check on
  the raw body).
- Revoking another user's session id: 404, and that session still works.
- Revoked session: the next request with its token gets 401.
- `DELETE /v1/auth/sessions` keeps the current session and ends all others.
- Missing CSRF header on `DELETE`: 403.
- Bearer identity: 403.
- Expired sessions are not listed.
- Database integration test for `deleteOwned` (wrong user deletes nothing).
- Mutation check: drop the `user_id` condition and the cross-user test must fail.

## Consequences

- Additive API change; existing clients are unaffected.
- No migration, no new infrastructure.
- Rollback: remove the routes; no data changes to undo.
