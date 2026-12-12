# Runbook: sign-in rate-limit store

Sign-in, setup and password-change limits are counted in PostgreSQL (table `rate_limit_counters`,
[ADR 0019](../architecture/decisions/0019-shared-rate-limit-store.md)). Every instance shares them.

## Configuration

| Variable                 | Default    | Notes                                                                 |
| ------------------------ | ---------- | --------------------------------------------------------------------- |
| `ORVEN_RATE_LIMIT_STORE` | `postgres` | `memory` keeps counts per process; refused when `NODE_ENV=production` |
| `ORVEN_TRUSTED_PROXIES`  | empty      | Decides the client IP the limits key on (ADR 0018)                    |

## What to watch

The server logs with `component: "rate-limit"`:

- `Rate limit exceeded` (warn), with `keyClass` and `retryAfterSeconds`.
  - A spike in `login-ip` is guessing from few addresses.
  - A steady stream over many addresses is visible in the proxy logs instead.
- `Rate limit store failed` (error), with `keyClass`, `operation` and `err`.
  - `operation: "hit"`: sign-ins answer `503` until the store works again. This is intended (fail
    closed). Check database health first (`/health/ready`).
  - `operation: "refund"` or `"reset"`: harmless for security. A successful sign-in stayed counted.

Useful queries (read-only):

```sql
-- Active windows per class
SELECT split_part(key, ':', 1) AS class, count(*), max(hits)
  FROM rate_limit_counters WHERE window_ends_at > now() GROUP BY 1;

-- Table size (pruned every 15 minutes)
SELECT pg_size_pretty(pg_total_relation_size('rate_limit_counters'));
```

Keys are HMACs, so a client IP cannot be read back from the table alone. To check whether an
address is limited, compute the stored key: the class, a colon, and the base64url
HMAC-SHA-256 of the full key (for example `login-ip:203.0.113.7`) under the key the server
derives from `ORVEN_PREVIEW_SECRET` (`storedRateLimitKey` in `@orven/database`, with the HKDF
derivation in `apps/server/src/application.ts`). Treat the table as personal data all the same:
anyone holding the dump and the preview secret can test candidate addresses.

## Unlocking a client

Deleting a row gives that key a fresh budget immediately. Prefer waiting for the window to end
(at most 15 minutes for login), and never delete all rows during an attack.

```sql
DELETE FROM rate_limit_counters WHERE key = '<stored key>';
```

Account locks are separate (`local_accounts.locked_until`). The operator recovery CLI handles
them (ADR 0010).

## Failure scenarios

| Scenario                        | Effect                                 | Action                                            |
| ------------------------------- | -------------------------------------- | ------------------------------------------------- |
| Database down                   | Sign-ins answer `503`; readiness fails | Restore the database; nothing to reset afterwards |
| Lock or statement timeouts      | Affected sign-ins answer `503`         | Look for long transactions locking the table      |
| Database failover               | Counters continue on the new primary   | None                                              |
| Table bloat after a long attack | Larger table, still indexed            | Pruning catches up; `VACUUM` runs automatically   |

## Rollback

Migration `0009_rate_limit_counters` is additive. To roll back the release:

1. Deploy the previous release. It ignores the table and counts in memory per process.
2. Optionally drop the table with the previous release's migration CLI (`migrate down` once),
   only if nothing newer depends on it.

Do not set `ORVEN_RATE_LIMIT_STORE=memory` as a "rollback" in production: the server refuses it.
