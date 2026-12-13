# Deployment: supported topologies

How to run the showcase in connected mode next to OrvenCMS so that login rate limits work. The
short version: exactly one appending proxy in front of the showcase, OrvenCMS on a private
network, one OrvenCMS process. Everything else shares or exposes the login budget.

The full setting-by-setting table is the
[deployment matrix in `SECURITY.md`](SECURITY.md#login-rate-limits-deployment-matrix). This page
explains the topologies behind it.

## How the client address is chosen

The two sides use different rules:

- **OrvenCMS** (`resolveClientIp` in `apps/server/src/client-ip.ts`, core ADR 0018): reads
  `X-Forwarded-For` only when the socket peer is listed in `ORVEN_TRUSTED_PROXIES`, walks it from
  the right past listed hops, and takes the first unlisted entry; otherwise the socket address.
  The list is empty by default, and `ORVEN_TRUST_PROXY=true` is refused at start-up.
  Failed logins are counted per resolved address (`login-ip:<address>`, 10 per 15 minutes) in
  process memory (`createRateLimiter` in `packages/api/src/security.ts`).
- **Showcase** (`visitorAddress` in `src/server/orven/client.server.ts`): with
  `ORVEN_SHOWCASE_TRUST_PROXY=true`, the right-most `X-Forwarded-For` entry; otherwise the socket
  peer. When it has an address, it sends that one address as `X-Forwarded-For` on every
  OrvenCMS request.

The showcase does not accept a list of trusted proxies yet (U1 below). Its right-most entry is
right only when exactly one trusted hop appended it.

## Supported topology

```text
 visitors ──HTTPS──▶ reverse proxy ──▶ showcase ──private network──▶ OrvenCMS ──▶ PostgreSQL
                     (appends peer     (ORVEN_SHOWCASE_            (ORVEN_TRUSTED_PROXIES=
                      to XFF, TLS)      TRUST_PROXY=true)            <showcase address>, one
                                                                     process, port not public)
```

Settings:

| Where    | Setting                        | Value                                                                           |
| -------- | ------------------------------ | ------------------------------------------------------------------------------- |
| Proxy    | `X-Forwarded-For`              | append the peer address (do not pass client XFF as is)                          |
| Proxy    | TLS                            | terminate HTTPS; redirect HTTP                                                  |
| Showcase | `ORVEN_SHOWCASE_TRUST_PROXY`   | `true`                                                                          |
| Showcase | `ORVEN_SHOWCASE_COOKIE_SECURE` | `true` (default; `false` is refused in production)                              |
| Showcase | `ORVEN_API_URL`                | the private OrvenCMS address, not its public URL                                |
| OrvenCMS | `ORVEN_TRUSTED_PROXIES`        | the showcase's address only (the hop that connects to OrvenCMS)                 |
| OrvenCMS | network                        | port reachable only by the showcase (and one appending proxy for other clients) |
| OrvenCMS | replicas                       | one process (see [Multiple instances](#multiple-instances))                     |

Why each point matters:

1. One appending proxy makes the right-most entry the visitor's address, so the showcase forwards
   the visitor, not the proxy.
2. The showcase must reach OrvenCMS directly. A proxy or load balancer on that path that appends
   to `X-Forwarded-For` makes the right-most entry the showcase's address: one shared bucket
   again, unless both that proxy and the showcase are listed in `ORVEN_TRUSTED_PROXIES`. A
   layer-4 balancer, or one that leaves the header unchanged, is fine.
3. OrvenCMS believes `X-Forwarded-For` only from peers listed in `ORVEN_TRUSTED_PROXIES`. Anyone
   who connects from a listed address chooses their own bucket, so list only the showcase, and
   never an address other clients share (such as a Docker gateway that relays every local
   connection).

The OrvenCMS admin and other API clients also need a path to OrvenCMS. A client that connects
from an unlisted address is counted under its own socket address, and its `X-Forwarded-For` is
ignored. If those clients come through their own appending proxy, list that proxy too.

## Local development

```text
 browser ──▶ showcase (localhost:3000) ──▶ OrvenCMS (localhost:4000)
```

Defaults: `ORVEN_SHOWCASE_TRUST_PROXY=false`, `ORVEN_TRUSTED_PROXIES` empty. OrvenCMS counts
every showcase sign-in under the showcase's socket address, so all local users share one bucket
of 10 failures per 15 minutes. That is fine for one developer. To count local visitors
separately, set `ORVEN_TRUSTED_PROXIES=127.0.0.1,::1` on OrvenCMS.

Cookies in development: `http://localhost` is a secure context in current Chromium and Firefox,
so the default `Secure`, `__Host-` cookies of connected mode (session, device, organization)
work there without HTTPS. Reaching the dev server over plain HTTP by
another name (a LAN address, a container hostname) drops them: set
`ORVEN_SHOWCASE_COOKIE_SECURE=false` for that development session only. Production refuses
that setting (see "Production notes").

## Unsupported topologies

| Topology                                                           | Consequence                                                                 |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Two proxy hops (CDN in front of the proxy, or two proxies)         | the showcase takes the inner hop: one bucket per CDN edge or proxy (shared) |
| A shared address (Docker gateway, NAT) in `ORVEN_TRUSTED_PROXIES`  | anyone behind it can send a forged `X-Forwarded-For`: **spoofable** bucket  |
| Showcase not listed in `ORVEN_TRUSTED_PROXIES`                     | every showcase visitor counts as the showcase server: one **shared** bucket |
| Showcase reachable directly with `ORVEN_SHOWCASE_TRUST_PROXY=true` | the visitor writes the right-most entry: **spoofable** bucket               |
| Appending proxy between showcase and OrvenCMS, showcase unlisted   | OrvenCMS stops at the showcase's address: one **shared** bucket             |
| Several OrvenCMS processes                                         | per-IP budget multiplies by the number of processes                         |

A shared bucket means one person guessing passwords blocks sign-in for every showcase user
until the window passes (F1). Since Phase 3A.2 the showcase forwards the OrvenCMS known-device
cookie (ADR-0002), so users signing in again from a browser they used before are exempt from the
per-IP limit and the account lock, in every topology. New browsers are not. A spoofable bucket means a guesser rotates addresses and is
limited only by the account lock. In both cases the account lock (10 failures, 15 minutes per
account) still applies, because it lives in PostgreSQL.

## Multiple instances

| Counter                          | Where it lives                     | Shared across replicas |
| -------------------------------- | ---------------------------------- | ---------------------- |
| Per-IP login limit (OrvenCMS)    | memory of each OrvenCMS process    | no; reset on restart   |
| Password-change limit (OrvenCMS) | memory of each OrvenCMS process    | no                     |
| Account lockout (OrvenCMS)       | PostgreSQL                         | yes                    |
| Known-device failures (OrvenCMS) | PostgreSQL (`known_devices`)       | yes                    |
| Showcase login limit             | none (the showcase has no limiter) | n/a                    |

Consequences:

- **Distributed rate limiting is not implemented.** With N OrvenCMS processes, a client gets up
  to N times the per-IP budget, depending on how the balancer spreads requests. A restart resets
  the budget. This is upstream finding ARC-08 and open owner decision D10 ("Rate-limit store and
  reverse-proxy responsibility", `docs/audits/PHASE3_CONTINUATION.md` in the repository root).
- The showcase keeps sessions in cookies only, so several showcase instances behind the one
  appending proxy are fine for sessions. The proposed showcase pre-limit (S2 in
  `PHASE-3A-REMEDIATION.md`) would also be per process.

Recommendation until D10 is decided:

- Run **one OrvenCMS process**, or
- put a login rate limit in the proxy or at the edge (keyed by the visitor address the proxy
  sees, on the showcase's sign-in server function and on OrvenCMS's `POST /v1/auth/login`).

What a shared store would need (**upstream work, not planned in the showcase**):

- A limiter port in `packages/api` with `hit`, `refund` and `reset` (the current `RateLimiter`
  interface), so stores can be swapped.
- A PostgreSQL store (no new infrastructure, one write per counted request) or a Redis store
  (new service to run and secure). D10 lists both.
- Atomic reserve-before-check, as the account and device counters already do, so bursts across
  replicas cannot exceed the budget.
- Keys by the resolved client address, which is only as good as the proxy setup above.

## Upstream proposal U1: trusted proxy list

Implemented in OrvenCMS as `ORVEN_TRUSTED_PROXIES` (core ADR 0018), which replaced the boolean
`ORVEN_TRUST_PROXY`; not yet in the showcase, which keeps `ORVEN_SHOWCASE_TRUST_PROXY`. The rule:
walk `X-Forwarded-For` from the right, skip entries from trusted proxies, and take the first
untrusted one. If the socket peer is not trusted, ignore the header. This supports CDN plus proxy
and refuses forged entries from untrusted peers. The showcase would use the same rule for its own
setting. Details in `PHASE-3A-REMEDIATION.md`, U1.

## Production notes

- `pnpm start` runs `vite preview`, which is not a hardened production server. Put a real
  reverse proxy in front of it (timeouts, body limits, header hygiene), or deploy the build to a
  proper Node.js host.
- HTTPS is required. In connected mode, `ORVEN_SHOWCASE_COOKIE_SECURE=false` stops a
  production runtime at start-up, so in production the session, known-device and
  organization-preference cookies are always `Secure` with the `__Host-` prefix
  (`__Host-orven_showcase_session`, `__Host-orven_showcase_device`,
  `__Host-orven_organization`). The UI's `sidebar_state` cookie is set by browser script, holds
  only the sidebar's open state, and is neither `Secure` nor `HttpOnly`.
  A production runtime is any `vite build` output (what `pnpm start` serves), even one built
  with `NODE_ENV=development`, or any process with `NODE_ENV=production`. Terminate TLS at the
  proxy and keep the proxy-to-showcase hop on a private network. Demo mode has no accounts and
  its cookies are never `Secure` (`SECURITY.md`); a production server runs it only when
  `ORVEN_SHOWCASE_MODE=demo` is set explicitly.
- Frame protection: the showcase sends `frame-ancestors 'none'` and `X-Frame-Options: DENY`
  once `src/start.ts` sets them (Phase 3A.1). A build without that file needs the proxy to set
  them. Check the response headers of the deployed site either way.
- Only self-hosted OrvenCMS is supported (`AUTHENTICATION.md`).
