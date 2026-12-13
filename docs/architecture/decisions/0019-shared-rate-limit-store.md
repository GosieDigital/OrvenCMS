# 0019 – Shared store for sign-in rate limits

- Status: Accepted
- Date: 2026-12-12
- Resolves: owner decision D10 for sign-in limits (Phase 3A.2), the sign-in part of ARC-08 and
  OPS-11. Public delivery, preview, media and authenticated API limits (the rest of ARC-08) stay
  open.
- Related: [0010](0010-setup-and-admin-authentication.md) (sign-in limits and lockout),
  [0018](0018-trusted-proxies.md) (client IPs)

## Context

The login, setup and password-change limits lived in memory, per server process. With two
replicas, an attacker got twice the budget. With N replicas it got N times. A restart reset every
window. Account lockout and the known-device counters were already in PostgreSQL and shared.

The owner accepted D10:

- a shared, centralized store, preferably Redis if compatible with the existing infrastructure;
- atomic counters, shared across instances, with TTL;
- limits by account and source IP;
- race protection;
- defined behaviour when the store is unavailable, plus monitoring.

The store must never become an authentication bypass. Production must never fall back silently to
in-memory limits. No new infrastructure dependency without evaluating project conventions.

## Decision

### Store: PostgreSQL, behind a port

**PostgreSQL**, not Redis. Redis appears nowhere in the project: not in code, compose templates,
CI or docs. Adding it would make every self-hosted installation run, secure, back up and monitor a
second stateful service for one feature. PostgreSQL is already required, already highly available
wherever OrvenCMS is, and already holds the lockout and device counters that these limits
complement. Sign-in volume is low (a write per attempt), well within what one indexed upsert
handles. The owner decision package listed "PostgreSQL store" as the recommended follow-up.

The store sits behind a port, so Redis stays possible without touching the policy:

- `RateLimitStore` in `@orven/core`, with three operations:
  - `increment(key, windowMs)` → `{ count, resetInMs }`
  - `decrement(key)`
  - `delete(key)`
- Implementations:
  - `createMemoryRateLimitStore` (`@orven/api`): one process; development and tests.
  - `createPostgresRateLimitStore` (`@orven/database`): shared.
- A Redis adapter would implement the same port (`INCR` plus `PEXPIRE NX` in one `MULTI`, or a Lua
  script) and needs a new ADR for the dependency.

### Separation

| Concern       | Where                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------- |
| Policy        | `createRateLimiter` (`@orven/api`): limits, refunds, failure handling, events             |
| Storage port  | `RateLimitStore` (`@orven/core`)                                                          |
| Backend       | `createPostgresRateLimitStore` (`@orven/database`), migration `0009_rate_limit_counters`  |
| Configuration | `ORVEN_RATE_LIMIT_STORE` (`apps/server/src/config.ts`): `postgres` (default) or `memory`  |
| Health        | Readiness already pings PostgreSQL and checks migrations (the store is the same database) |
| Monitoring    | `onRateLimitEvent`: `limited` (warn) and `store_failed` (error) logs, key class only      |

### PostgreSQL backend

- Table `rate_limit_counters (key text PRIMARY KEY, hits integer, window_ends_at timestamptz)`.
  It is a logged table, not `UNLOGGED`: an unlogged table is emptied after a crash and not
  replicated, so a failover would hand out fresh budgets.
- **Atomic.** Every hit is one `INSERT … ON CONFLICT (key) DO UPDATE … RETURNING`. PostgreSQL
  serializes concurrent hits on a key with the row lock, also across instances.
  - Expired windows restart in the same statement.
  - No read-modify-write happens in the application.
- **One clock.** Windows use the database's `now()`, so app servers with skewed clocks agree on
  when a window ends.
- **Privacy.** Stored keys are `<class>:<HMAC-SHA-256 of the full key>`, keyed with a secret
  derived from `ORVEN_PREVIEW_SECRET` (HKDF, label `orven/rate-limit-keys/v1`): client IPs and
  user ids are not kept in clear text. The class (`login-ip`, `setup`, `password`) stays
  readable for operators. This is pseudonymisation: a plain SHA-256 (the first version) could be
  reversed from a dump by trying all 2^32 IPv4 addresses or every user id; the HMAC cannot be
  recomputed without the secret, but whoever holds both the dump and the secret can still test
  candidates. Rotating the preview secret resets the counters.
- **TTL.** Windows end by time. Rows of ended windows are deleted in batches every 15 minutes by
  the server's maintenance task (`prune`, batches of 10 000 until one comes back short, at most
  20 per run). An ended window is never counted, pruned or not. The delete re-checks the window's
  end on the row itself, so a window that an increment restarts while prune runs is kept (a
  Phase 3A.3 review found and a test now reproduces the race).
- **Refunds near a boundary.** A refund (`decrement`) applies to the current window only. A hit
  counted in one window and refunded after the next began takes one hit off the new window:
  at most one extra attempt per window boundary. Accepted and documented.
- **Keys** are unchanged:
  - `login-ip:<ip>` (per source IP);
  - `setup:<ip>`;
  - `password:<userId>` (per account, for password changes).

  The per-account login limit is the account lock (in PostgreSQL since P3-09), and the known
  device is the per-device budget. Neither changes here.

### Failure policy

| Situation                                       | Behaviour                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Store unavailable (connection refused, DB down) | The hit fails: `503` with `Retry-After: 5`, a `store_failed` error log. The attempt does not run, so no password check happens. **Fail closed.** |
| Connection or lock timeout                      | The same. Bounded by `ORVEN_DATABASE_CONNECT_TIMEOUT_MS`, `ORVEN_DATABASE_LOCK_TIMEOUT_MS` and `ORVEN_DATABASE_STATEMENT_TIMEOUT_MS`.            |
| Partial failure: counted, but the refund fails  | The success stays counted (stricter). The refund error is logged, and the sign-in itself succeeds.                                               |
| Reset fails                                     | The window stays (stricter); logged.                                                                                                             |
| Store restart or failover                       | Counters are durable and replicated with the database; windows continue.                                                                         |
| Application restart                             | Counters survive (they used to reset).                                                                                                           |
| Counter expiration                              | The next hit after `window_ends_at` starts a new window atomically.                                                                              |
| Concurrent logins                               | Serialized per key by PostgreSQL. A burst gets exactly `limit` attempts through, whatever instance it hits.                                      |
| `ORVEN_RATE_LIMIT_STORE=memory` in production   | Refused at start-up. There is no automatic fallback to memory at any time.                                                                       |

The login flow itself also needs PostgreSQL (accounts, lockout), so a database outage already
failed sign-in. The new guarantee is that a failing **store** never lets an attempt through while
the rest works.

### Unchanged

- Limits and windows: login 10 failures per 15 minutes per IP; setup 10 per hour per IP.
- Lockout: 10 failures lock an account for 15 minutes.
- Known-device exemptions: a known device of the account skips the per-IP limit and the account
  lock, and its password is always checked.
- Only failures use up the per-IP budget (a success is refunded).
- Proxy-level limits remain recommended as an additional layer (`docker-deployment.md`).

## Consequences

- Every sign-in attempt writes one row in PostgreSQL. A flood of rotating IPs grows the table by
  one small row per address and window. Pruning removes ended windows. Proxy limits bound the
  flood.
- Rollback needs the previous release, since migration 0009 is additive: see the runbook.
- Not covered: rate limits on public delivery, preview, media, uploads and the authenticated API
  (ARC-08, PERF-01). There is still no metrics endpoint: monitoring is through structured logs.

## Threat model

| Threat                                                  | Handling                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| Spreading attempts over replicas to multiply the budget | One shared counter per key                                         |
| Restarting or crashing an instance to reset windows     | Counters are in PostgreSQL                                         |
| Concurrent burst racing a check                         | Atomic upsert; counted before the password check                   |
| Making the store fail to bypass limits                  | Fail closed (503); no fallback                                     |
| Spoofing the source IP                                  | ADR 0018 (trusted proxies)                                         |
| Reading IPs from a database dump                        | Keys are HMACs under a server secret (pseudonymous, not anonymous) |
| Filling the table with rotating IPs                     | Small rows, batched pruning, proxy limits; no lockout effect       |

## Verification

- Unit (`packages/api/src/security.test.ts`):
  - policy: limit, Retry-After, refund, reset, concurrency, event without key;
  - failure policy: closed on increment failure, stricter on refund or reset failure;
  - a throwing monitoring hook changes nothing.
- Integration, store (`packages/database/src/repositories/rate-limit.integration.test.ts`):
  - real PostgreSQL;
  - atomic under 40 concurrent hits;
  - two pools;
  - TTL, refund bounds, restart, prune;
  - unreachable database and recovery;
  - hashed keys.
- Integration, servers (`tests/integration/src/shared-rate-limit.test.ts`):
  - two server instances on one database;
  - concurrent burst over both;
  - restart;
  - fail-closed 503 for the right password while the table is locked, then recovery;
  - lockout and known-device regression across instances.
- Mutation checks, each making tests fail:
  - fail-open on store error;
  - per-process store in the server;
  - read-then-write instead of the atomic upsert;
  - refund without its guards.

## Rollback

See `docs/operations/rate-limit-store.md`.
