# Deployment: supported topologies

How to run the showcase in connected mode next to OrvenCMS so that sign-in limits work. In
short: list the proxies each side may trust, keep OrvenCMS on a private network, and keep the
layers below in place.

The setting-by-setting table is the
[deployment matrix in `SECURITY.md`](SECURITY.md#login-rate-limits-deployment-matrix). This page
explains the topologies behind it.

**Canonical sources.** The rules for OrvenCMS itself live in the core repository: trusted
proxies in core ADR 0018 (`docs/architecture/decisions/0018-trusted-proxies.md`), the shared
rate-limit store in core ADR 0019 and its runbook (`docs/operations/rate-limit-store.md`). This
page covers only the showcase's side and how the layers fit together.

## How the client address is chosen

Both sides use the same rule (`client-ip.server.ts` here, `apps/server/src/client-ip.ts` in
OrvenCMS, core ADR 0018):

1. Take the socket peer. If it is not in the trusted-proxy allowlist, it is the client, and
   `X-Forwarded-For` is ignored, so a visitor cannot spoof it.
2. If the peer is a trusted proxy, walk `X-Forwarded-For` from the right. Each trusted entry is
   another proxy; the first untrusted entry is the client. Entries to its left are never read.
3. A missing, malformed or over-long header (over 2048 characters or 20 hops) stops the walk at
   the last trusted hop. An unknown peer gives the shared `unknown` bucket.

The allowlist holds IP addresses and CIDR ranges. It is empty by default; private ranges are not
trusted implicitly; `/0`, ranges wider than /8 (IPv4) or /16 (IPv6), IPv6 ranges that cover
the IPv4-mapped space (`::ffff:0:0/96`, which would trust every IPv4 peer) and invalid entries
are refused at start-up. Of an `X-Forwarded-For` longer than 2048 characters only the
right-most part is read.

| Side     | Setting                                                  | Default |
| -------- | -------------------------------------------------------- | ------- |
| Showcase | `ORVEN_SHOWCASE_TRUSTED_PROXIES`                         | empty   |
| Showcase | `ORVEN_SHOWCASE_TRUST_PROXY` (`true` refused since 3A.2) | —       |
| OrvenCMS | `ORVEN_TRUSTED_PROXIES` (core ADR 0018)                  | empty   |
| OrvenCMS | `ORVEN_TRUST_PROXY` (`true` refused since core ADR 0018) | —       |

The showcase sends the one address it resolved as `X-Forwarded-For` to OrvenCMS, and nothing
when the address is unknown (OrvenCMS then counts the showcase itself: a shared, stricter
budget). OrvenCMS counts failed sign-ins per resolved address (`login-ip:<address>`, 10 per 15
minutes) in PostgreSQL by default (`ORVEN_RATE_LIMIT_STORE`, core ADR 0019), shared by all
OrvenCMS processes.

## Sign-in limits: the layers

A sign-in through the showcase passes these checks in order. Each is a separate layer; none
replaces another.

| #   | Layer                          | Keyed by                              | Default                         | Lives in                | Shared across instances |
| --- | ------------------------------ | ------------------------------------- | ------------------------------- | ----------------------- | ----------------------- |
| 1   | Proxy or edge limit (operator) | what the proxy sees                   | operator's choice               | the proxy               | depends on the proxy    |
| 2   | Showcase pre-limit (S2)        | visitor address via the showcase list | 5 failures per 15 min           | showcase process memory | no                      |
| 3   | OrvenCMS per-IP limit          | address via the OrvenCMS proxy rule   | 10 attempts per 15 min          | PostgreSQL              | yes                     |
| 4   | OrvenCMS account lock          | account                               | locked 15 min after 10 failures | PostgreSQL              | yes                     |
| 5   | OrvenCMS known-device failures | device                                | device revoked after 5 failures | PostgreSQL              | yes                     |

How they relate:

- **Showcase pre-limit (2)** counts failed attempts per visitor address, before OrvenCMS is
  called. A success gives its slot back. Clearing cookies or restarting the browser does not
  reset it, because it is keyed by address (IPv6 by /64), not by any cookie. It caps how fast
  one visitor spends OrvenCMS's budgets, but it does **not** stop one visitor from locking
  someone else's account: OrvenCMS counts an account's failures since its last successful
  sign-in, with no time window, so 5 failures now and 5 after the window ends still reach the
  lock (10). Only a browser with a known-device cookie for that account keeps signing in then.
  Closing this needs a core change (failures that decay with time; backlog B7). It is in memory
  per process: a restart forgets it and several showcase instances each count separately.
  Layers 3 to 5 stay in force behind it.
  Thresholds: `ORVEN_SHOWCASE_SIGNIN_LIMIT` (1 to 1000) and
  `ORVEN_SHOWCASE_SIGNIN_WINDOW_SECONDS` (60 to 86400). When it refuses, the visitor sees the
  same "Too many sign-in attempts" message as for OrvenCMS's limit, and the server logs
  `[showcase] sign-in pre-limit reached (<visitor|unknown> bucket)`, without the address. It
  tracks at most 10 000 visitors; when the table is full of live entries, the oldest is
  evicted. Filling it needs 10 000 distinct addresses or /64s, whose owner has that many budgets
  anyway; a shared overflow bucket would instead let them lock out every new visitor.
- **OrvenCMS per-IP limit (3)** is only as good as the address it sees: the showcase's forwarded
  address, trusted through OrvenCMS's own proxy rule. With the shared store (core ADR 0019)
  it is shared by all OrvenCMS instances and survives restarts, and it fails closed (503)
  when the store is unavailable.
- **Account lock (4)** and **known-device failures (5)** do not depend on addresses at all.
  A known device (ADR-0002) is exempt from layers 3 and 4, not from 2: the showcase cannot tell a
  real device cookie from a forged one, only OrvenCMS can.

## Supported topology

```text
 visitors ──HTTPS──▶ reverse proxy ──▶ showcase ──private network──▶ OrvenCMS ──▶ PostgreSQL
                     (appends peer     (ORVEN_SHOWCASE_TRUSTED_     (trusts the showcase:
                      to XFF, TLS)      PROXIES=<proxy address>)     see table, port not public)
```

| Where    | Setting                          | Value                                                                           |
| -------- | -------------------------------- | ------------------------------------------------------------------------------- |
| Proxy    | `X-Forwarded-For`                | append the peer address                                                         |
| Proxy    | TLS                              | terminate HTTPS; redirect HTTP                                                  |
| Showcase | `ORVEN_SHOWCASE_TRUSTED_PROXIES` | the proxy's address (and, for a CDN in front of it, the CDN's published ranges) |
| Showcase | `ORVEN_SHOWCASE_COOKIE_SECURE`   | `true` (default; `false` is refused in production)                              |
| Showcase | `ORVEN_API_URL`                  | the private OrvenCMS address, not its public URL                                |
| OrvenCMS | `ORVEN_TRUSTED_PROXIES`          | the showcase's address only (the hop that connects to it)                       |
| OrvenCMS | network                          | port reachable only by the showcase and the trusted proxy                       |
| OrvenCMS | rate-limit store                 | `ORVEN_RATE_LIMIT_STORE=postgres` (default): any number of replicas             |

Why each point matters:

1. The showcase reads `X-Forwarded-For` only from the listed proxy, so visitors reaching the
   showcase some other way cannot choose their bucket. With a CDN in front of the proxy, list
   both: the walk then skips both hops.
2. The showcase should reach OrvenCMS directly. A proxy or load balancer between them that
   appends to `X-Forwarded-For` is fine only if both it and the showcase are listed in
   `ORVEN_TRUSTED_PROXIES`; otherwise the right-most entry is the showcase: one shared bucket. A
   layer-4 balancer, or one that leaves the header unchanged, is fine.
3. OrvenCMS believes `X-Forwarded-For` only from peers listed in `ORVEN_TRUSTED_PROXIES`. Anyone
   who connects from a listed address chooses their own bucket, so list only the showcase (and
   such a proxy), never an address other clients share (such as a Docker gateway that relays
   every local connection).

The OrvenCMS admin and other API clients also need a path to OrvenCMS. A client that connects
from an unlisted address is counted under its own socket address, and its `X-Forwarded-For` is
ignored. If those clients come through their own appending proxy, list that proxy too.

## Local development

```text
 browser ──▶ showcase (localhost:3000) ──▶ OrvenCMS (localhost:4000)
```

Defaults: no trusted proxies on either side. OrvenCMS counts every showcase sign-in under the
showcase's address, so all local users share one OrvenCMS bucket; the showcase pre-limit keys
on the browser's socket address. That is fine for one developer. To count local visitors
separately in OrvenCMS too, set `ORVEN_TRUSTED_PROXIES=127.0.0.1,::1` on it.

Cookies in development: `http://localhost` is a secure context in current Chromium and Firefox,
so the default `Secure`, `__Host-` cookies of connected mode (session, device, organization)
work there without HTTPS. Reaching the dev server over plain HTTP by
another name (a LAN address, a container hostname) drops them: set
`ORVEN_SHOWCASE_COOKIE_SECURE=false` for that development session only. Production refuses
that setting (see "Production notes").

The connected E2E suite sets `ORVEN_SHOWCASE_TRUSTED_PROXIES=127.0.0.1,::1`, because Playwright
connects from localhost and gives each test its own `X-Forwarded-For` address.

## Unsupported topologies

| Topology                                                          | Consequence                                                                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| A proxy hop that is not listed (CDN, second proxy)                | the unlisted hop is taken as the visitor: one **shared** bucket, and a shared pre-limit: 5 failures block everyone, known devices too |
| A shared address (Docker gateway, NAT) in `ORVEN_TRUSTED_PROXIES` | anyone behind it can send a forged `X-Forwarded-For`: **spoofable** bucket                                                            |
| Showcase not listed in `ORVEN_TRUSTED_PROXIES`                    | every showcase visitor counts as the showcase server: one **shared** bucket                                                           |
| Appending proxy between showcase and OrvenCMS, showcase unlisted  | OrvenCMS stops at the showcase's address: one **shared** bucket                                                                       |
| Several OrvenCMS processes with `ORVEN_RATE_LIMIT_STORE=memory`   | per-IP budget multiplies by the number of processes (memory is refused in production)                                                 |
| A trusted-proxy entry that covers visitor addresses               | those visitors can write their own `X-Forwarded-For`: **spoofable** bucket                                                            |

A shared bucket means one person guessing passwords blocks sign-in for every showcase user
until the window passes (F1). Users signing in again from a browser they used before (a known
device, ADR-0002) are exempt from OrvenCMS's per-IP limit and account lock (layers 3 and 4) in
every topology, but not from the showcase pre-limit (layer 2). When the showcase's own list is
wrong, so that every visitor resolves to a proxy's address, the pre-limit bucket is shared too:
one visitor with 5 failed sign-ins blocks every sign-in through the showcase, known devices
included, until the window passes. This is worse than the shared OrvenCMS bucket alone, so check
`ORVEN_SHOWCASE_TRUSTED_PROXIES` against every proxy hop.
A spoofable bucket means a guesser rotates addresses and is limited by the account lock and,
in the showcase, by its own pre-limit only as far as the showcase's own allowlist is right.

## Multiple instances

| Counter                          | Where it lives                     | Shared across replicas |
| -------------------------------- | ---------------------------------- | ---------------------- |
| Per-IP login limit (OrvenCMS)    | PostgreSQL (`rate_limit_counters`) | yes                    |
| Password-change limit (OrvenCMS) | PostgreSQL (`rate_limit_counters`) | yes                    |
| Account lockout (OrvenCMS)       | PostgreSQL                         | yes                    |
| Known-device failures (OrvenCMS) | PostgreSQL (`known_devices`)       | yes                    |
| Showcase pre-limit (S2)          | memory of each showcase process    | no; reset on restart   |

Consequences:

- **OrvenCMS rate limits are shared.** With the default `ORVEN_RATE_LIMIT_STORE=postgres`, all
  OrvenCMS processes count in one PostgreSQL table, atomically, so N replicas still give a client
  one per-IP budget, and a restart does not reset it (core ADR 0019, which resolves owner
  decision D10 and the sign-in part of upstream ARC-08). If the store is unavailable, sign-in
  fails closed with `503`: sign-ins stop rather than go unlimited. See the core runbook
  (`docs/operations/rate-limit-store.md`) for monitoring. `ORVEN_RATE_LIMIT_STORE=memory` is for
  development and tests and is refused in production.
- The budget is keyed by the resolved client address, which is only as good as the proxy setup
  above.
- The showcase keeps sessions in cookies only, so several showcase instances behind the proxy
  are fine for sessions. Each counts its own pre-limit, so N instances allow up to N times the
  showcase budget per visitor; OrvenCMS's limits behind them do not multiply.
- A login rate limit in the proxy or at the edge remains a useful extra layer (layer 1).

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
