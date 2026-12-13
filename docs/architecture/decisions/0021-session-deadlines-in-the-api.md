# 0021 – Session deadlines in the API

- Status: Proposed (Phase 3A.2, U3). Not implemented. Needs owner approval before any code.
- Date: 2026-12-12
- Related: [0010](0010-setup-and-admin-authentication.md) (sessions), [0020](0020-user-session-list-and-revoke.md)
  (session list), the TanStack Start showcase's security backlog
  (`examples/tanstack-start/docs/SECURITY-BACKLOG.md`, added with the showcase's Phase 3A.2 work,
  PR #53; "No expiry warning")

## Context

A self-hosted session ends at the earlier of two deadlines:

- **absolute** (`expires_at`): sign-in time plus `ORVEN_SESSION_ABSOLUTE_HOURS` (default 168);
  fixed;
- **idle** (`idle_expires_at`): last activity plus `ORVEN_SESSION_IDLE_MINUTES` (default 120),
  capped at the absolute deadline. `authenticate` slides it on an authenticated request, at most
  once a minute (`packages/accounts/src/service.ts`).

What the API exposes today (verified in `packages/api/src/routes/auth.ts`, `sessionView`):
`GET /v1/auth/session` returns `expiresAt` = **min(absolute, idle)** at the time of the response,
as an ISO-8601 UTC string, or `null` for bearer and cloud identities. Earlier showcase documents
described it as the absolute deadline only; that was wrong.

What a client cannot do with it:

1. **Tell which deadline it is.** It cannot know whether the value will move with activity
   (idle) or is final (absolute), so it cannot word a warning ("you will be signed out after
   inactivity" against "your session ends at 18:00; sign in again then").
2. **Check without extending.** Reading `GET /v1/auth/session` is itself an authenticated request
   and slides the idle deadline. A client that polls it to show a warning keeps the session alive
   forever and defeats the idle timeout. This is the main security point of this ADR.
3. **Correct for its clock.** Browser and BFF clocks drift. A client that compares the deadline to
   its own wall clock warns too early or too late.

## Decision (proposed)

1. **Additive fields on `Session`** (`GET /v1/auth/session`):

   | Field               | Type                 | Meaning                                             |
   | ------------------- | -------------------- | --------------------------------------------------- |
   | `expiresAt`         | ISO-8601 UTC or null | unchanged: min(absolute, idle)                      |
   | `idleExpiresAt`     | ISO-8601 UTC or null | new: the sliding deadline as stored                 |
   | `absoluteExpiresAt` | ISO-8601 UTC or null | new: the fixed deadline                             |
   | `serverTime`        | ISO-8601 UTC         | new: the server's clock when the response was built |

   Null for bearer and cloud identities, as `expiresAt` is today.

2. **A status read that does not slide:** `GET /v1/auth/session/deadlines` returns the four
   values above and nothing else. It authenticates the session with a non-touching variant
   (`authenticate(token, { touch: false })`), so it never moves `last_seen_at` or
   `idle_expires_at`. Ending a session sooner is always safe; this switch can only do that, never
   extend one. It does not count as activity for any other purpose either.

   Where the touch happens matters: today every cookie request is authenticated, and slid, in
   the shared session middleware (`packages/api/src/app.ts`) before any route runs. A
   non-touching call inside the route handler would come too late. The middleware must skip the
   touch for this one route (an explicit allowlist of non-touching routes, checked by path and
   method), and every other route keeps sliding. The mutation test below catches a route that
   still slides.

3. **Time format.** All values are RFC 3339 / ISO-8601 in UTC with a `Z` suffix and millisecond
   precision (`Date.prototype.toISOString`). No time zones, no offsets, no epoch numbers. Clients
   compute `remaining = deadline − serverTime` and count it down on a monotonic clock
   (`performance.now()`), never by comparing to their own `Date.now()`.

4. **Precision.** Because the touch is throttled to once a minute, the stored idle deadline can be
   up to 60 seconds earlier than "last request plus idle timeout". The API reports the stored
   value, which is the one the server enforces; clients must not add the throttle back.

## Client behaviour (showcase, after this lands upstream)

- The BFF reads `/deadlines` for the signed-in visitor; the browser gets only the remaining
  seconds and which deadline applies, never tokens.
- Poll only while a tab is visible, at most once a minute, and coordinate tabs over the existing
  `BroadcastChannel` so one tab polls.
- Warn 5 minutes before the deadline. For an idle deadline, offer "Stay signed in", which makes
  one ordinary (touching) request, only on the user's click: never automatically. For the
  absolute deadline, offer to save and sign in again (the editor's in-place re-sign-in, S4).
- At the deadline, behave as today (session-ended flow); the warning is a convenience, never
  the enforcement.

## Security considerations

- Exposes the idle and absolute timeouts of the caller's own session. Both are already derivable
  from `expiresAt` and operator configuration; no secret, nothing cross-user.
- The non-touching read is what keeps a warning UI from silently disabling the idle timeout. A
  test must prove it.
- `serverTime` reveals the server clock to an authenticated user; standard HTTP `Date` headers
  already do.

## Alternatives considered

| Option                                                                                                          | Verdict                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) Separate non-touching route `GET /v1/auth/session/deadlines`                                                | **Proposed.** Clearest: it cannot extend a session, is cheap (no membership lookups) and keeps the existing route unchanged.                                   |
| (b) Query option on the existing route (`?touch=false`)                                                         | Equally safe (it can only shorten), but mixes semantics on a heavier response (CSRF token, memberships) and adds a flag that is easy to forget. Second choice. |
| (c) Session metadata resource (`GET /v1/auth/sessions/current`, from ADR 0020), non-touching, with `serverTime` | Combines U2 and U3 into one schema. A good option if ADR 0020 is accepted first; then (a) is not needed.                                                       |
| (d) Push (SSE or WebSocket)                                                                                     | Needs its own non-touching authentication, multi-instance fan-out and proxy and BFF support. Heavy for little gain.                                            |
| (e) Deadlines as response headers on every authenticated response                                               | Lets clients count down passively and call (a) only near the end. Compatible with (a); can be added later.                                                     |

U2 (ADR 0020) and U3 (this ADR) stay separate decisions: either can be accepted alone.

## Backward compatibility

- `expiresAt` keeps its meaning and format. New fields are additive; the new route is new.
- SDK: new optional fields in `SessionDto`, a new `auth.sessionDeadlines()` call. Older clients
  ignore both.
- `openapi.json` regenerated.

## Tests required before merge

- `idleExpiresAt` and `absoluteExpiresAt` equal the stored row; `expiresAt` equals their minimum.
- Idle deadline is capped at the absolute deadline.
- `/deadlines` leaves `last_seen_at` and `idle_expires_at` unchanged (database assertion), across
  more than one minute of fake time; an ordinary request does slide them.
- An expired session gets 401 from `/deadlines` and is deleted, as with any request.
- `serverTime` is within a small tolerance of the test clock; all values end in `Z`.
- Bearer identity: nulls.
- Mutation check: make `/deadlines` touch the session and the non-sliding test must fail.

## Consequences

- Additive API change; no migration.
- Rollback: remove the route and the fields.
