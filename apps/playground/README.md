# @orven/playground

A runnable walkthrough of the SDK that performs the 0.0.1 vertical slice against a running server
(organization → brand → location → dish → read dish). Owner: **api-engineer**.

```bash
pnpm dev   # in one terminal (server + admin)
ORVEN_TOKEN=$(pnpm --filter @orven/server -s token) pnpm --filter @orven/playground start
```
