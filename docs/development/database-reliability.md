# Database reliability

How the OrvenCMS server behaves when PostgreSQL is slow, restarts or becomes unreachable (finding
DB-02 of the production readiness audit). The code is in `packages/database/src/connection.ts`
and the composition root `apps/server/src/application.ts`.

## Behaviour

| Situation                                                                                   | Behaviour                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL terminates an idle pooled connection (restart, `pg_terminate_backend`, failover) | The pool discards the connection, logs `Database connection lost; it will be replaced` (warn) and opens a new one on demand. The process keeps running.                                                                                                                                               |
| A connection breaks while checked out (e.g. inside a transaction)                           | The current or next query of that request fails, the transaction rolls back, the broken connection is discarded on release. A permanent per-connection error listener prevents a process crash.                                                                                                       |
| The database is unreachable                                                                 | Requests fail after `ORVEN_DATABASE_CONNECT_TIMEOUT_MS` (default 5 s) with **503** `problem+json`, code `unavailable`, `Retry-After: 5`. No connection details are exposed. The failure is logged at `error`.                                                                                         |
| Readiness during an outage                                                                  | `GET /health/ready` returns **503**, so orchestrators take the instance out of rotation. `GET /health` (liveness) stays 200 and the process is not restarted needlessly.                                                                                                                              |
| The database comes back                                                                     | New connections succeed; readiness returns 200 and requests are served again without a restart.                                                                                                                                                                                                       |
| Start-up while the database is still booting                                                | The server retries the first connection with bounded exponential backoff (0.5 s, 1 s, 2 s, 4 s, 8 s cap), `ORVEN_DATABASE_STARTUP_ATTEMPTS` times (default 5). Only outage errors are retried; wrong credentials fail at once. After the last attempt the start fails and the process exits non-zero. |
| Long statements, lock waits, abandoned transactions                                         | `statement_timeout` (30 s), `lock_timeout` (10 s) and `idle_in_transaction_session_timeout` (60 s) are set on every connection.                                                                                                                                                                       |
| Stale connections                                                                           | Idle connections close after `ORVEN_DATABASE_IDLE_TIMEOUT_MS` (30 s); every connection is replaced after 30 minutes; TCP keep-alive detects half-open connections.                                                                                                                                    |
| Shutdown (SIGTERM/SIGINT)                                                                   | The HTTP server stops accepting connections, in-flight requests finish, the pool is closed. If this takes longer than `ORVEN_SHUTDOWN_TIMEOUT_MS` (25 s) the process exits with code 1.                                                                                                               |

There is no unbounded retry anywhere and no `unhandledRejection` handler that would mask failures:
requests fail fast and visibly while the database is down, and recover by themselves once it is
back.

## Configuration

| Variable                                        | Default | Meaning                                                                                                                                                           |
| ----------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ORVEN_DATABASE_POOL_MAX`                       | `10`    | Connections per server process.                                                                                                                                   |
| `ORVEN_DATABASE_CONNECT_TIMEOUT_MS`             | `5000`  | Wait for a connection before failing the request with 503.                                                                                                        |
| `ORVEN_DATABASE_IDLE_TIMEOUT_MS`                | `30000` | Close idle pooled connections.                                                                                                                                    |
| `ORVEN_DATABASE_STATEMENT_TIMEOUT_MS`           | `30000` | `statement_timeout`.                                                                                                                                              |
| `ORVEN_DATABASE_LOCK_TIMEOUT_MS`                | `10000` | `lock_timeout`.                                                                                                                                                   |
| `ORVEN_DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS` | `60000` | `idle_in_transaction_session_timeout`.                                                                                                                            |
| `ORVEN_DATABASE_STARTUP_ATTEMPTS`               | `5`     | Connection attempts at start-up.                                                                                                                                  |
| `ORVEN_SHUTDOWN_TIMEOUT_MS`                     | `25000` | Upper bound for graceful shutdown. Keep it below the orchestrator's kill grace period (Docker: `stop_grace_period`, Kubernetes: `terminationGracePeriodSeconds`). |

## Observability

`DatabaseHandle.stats()` reports `total`, `idle`, `waiting` connections and the number of
background `connectionErrors` since start. It is not yet exported as a metric (no metrics endpoint
exists; see the production readiness audit).

## Tests

- `packages/database/src/connection.test.ts`: error classification and the bounded start-up retry.
- `tests/integration/src/database-resilience.test.ts` (PostgreSQL, `pnpm test:integration`): the
  server talks to PostgreSQL through an in-process TCP proxy, so the suite can cut and refuse
  connections and bring the database back on the same address. It covers terminated idle
  connections, a connection terminated inside a transaction, three outage/recovery cycles (503,
  readiness 503, recovery), concurrent requests during an outage, graceful shutdown while the
  database is unreachable, and start-up with a database that appears during the retry window or
  never does.

Removing the two pool error listeners makes the suite fail with unhandled `57P01` errors (the
original crash), which was checked when the fix was made.

## Limitations

- A real PostgreSQL restart or failover (as opposed to terminated sessions and a cut network path)
  is not part of the automated suite.
- Requests that were already running when the database went away fail; they are not retried,
  because retrying non-idempotent writes is not safe in general.
- Pool sizing under load has not been benchmarked (see the audit's performance findings).
