# Deployment: supported topologies

How to run the showcase in connected mode next to OrvenCMS so that sign-in limits work. In
short: list the proxies each side may trust, keep OrvenCMS on a private network, and keep the
layers below in place.

The setting-by-setting table is the
[deployment matrix in `SECURITY.md`](SECURITY.md#login-rate-limits-deployment-matrix). This page
explains the topologies behind it.

**Canonical sources.** The rules for OrvenCMS itself live in the core repository: trusted
proxies in core ADR 0018 (`docs/architecture/decisions/0018-trusted-proxies.md`), the shared
rate-limit store in core ADR 0019 and its runbook (`docs/operations/rate-limit-store.md`). Both
are proposed in open pull requests (GosieDigital/OrvenCMS#48, GosieDigital/OrvenCMS#49) and
**not merged** at the time of writing. This page covers only the showcase's side and how the
layers fit together.

## How the client address is chosen

Both sides use the same rule (`client-ip.server.ts` here, `apps/server/src/client-ip.ts` in
OrvenCMS once core ADR 0018 is merged):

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

| Side     | Setting                                                   | Default |
| -------- | --------------------------------------------------------- | ------- |
| Showcase | `ORVEN_SHOWCASE_TRUSTED_PROXIES`                          | empty   |
| Showcase | `ORVEN_SHOWCASE_TRUST_PROXY` (`true` refused since 3A.2)  | —       |
| OrvenCMS | `ORVEN_TRUSTED_PROXIES` (core ADR 0018, PR #48)           | empty   |
| OrvenCMS | `ORVEN_TRUST_PROXY=true` (current `main`; refused by #48) | `false` |

The showcase sends the one address it resolved as `X-Forwarded-For` to OrvenCMS, and nothing
when the address is unknown (OrvenCMS then counts the showcase itself: a shared, stricter
budget).

## Sign-in limits: the layers

A sign-in through the showcase passes these checks in order. Each is a separate layer; none
replaces another.

| #   | Layer                          | Keyed by                              | Default                         | Lives in                                  | Shared across instances |
| --- | ------------------------------ | ------------------------------------- | ------------------------------- | ----------------------------------------- | ----------------------- |
| 1   | Proxy or edge limit (operator) | what the proxy sees                   | operator's choice               | the proxy                                 | depends on the proxy    |
| 2   | Showcase pre-limit (S2)        | visitor address via the showcase list | 5 failures per 15 min           | showcase process memory                   | no                      |
| 3   | OrvenCMS per-IP limit          | address via the OrvenCMS proxy rule   | 10 attempts per 15 min          | process memory today; PostgreSQL with #49 | no today; yes with #49  |
| 4   | OrvenCMS account lock          | account                               | locked 15 min after 10 failures | PostgreSQL                                | yes                     |
| 5   | OrvenCMS known-device failures | device                                | device revoked after 5 failures | PostgreSQL                                | yes                     |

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
  address, trusted through OrvenCMS's own proxy rule. With the shared store (core ADR 0019,
  #49) it is shared by all OrvenCMS instances and survives restarts, and it fails closed (503)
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

| Where    | Setting                          | Value                                                                                                                     |
| -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Proxy    | `X-Forwarded-For`                | append the peer address                                                                                                   |
| Proxy    | TLS                              | terminate HTTPS; redirect HTTP                                                                                            |
| Showcase | `ORVEN_SHOWCASE_TRUSTED_PROXIES` | the proxy's address (and, for a CDN in front of it, the CDN's published ranges)                                           |
| Showcase | `ORVEN_SHOWCASE_COOKIE_SECURE`   | `true` (default; `false` is refused in production)                                                                        |
| Showcase | `ORVEN_API_URL`                  | the private OrvenCMS address, not its public URL                                                                          |
| OrvenCMS | client address                   | with #48: `ORVEN_TRUSTED_PROXIES=<showcase address>` (only the hop that connects to it); before: `ORVEN_TRUST_PROXY=true` |
| OrvenCMS | network                          | port reachable only by the showcase and the trusted proxy                                                                 |
| OrvenCMS | rate-limit store                 | with #49: `ORVEN_RATE_LIMIT_STORE=postgres` (default); before: one process                                                |

Why each point matters:

1. The showcase reads `X-Forwarded-For` only from the listed proxy, so visitors reaching the
   showcase some other way cannot choose their bucket. With a CDN in front of the proxy, list
   both: the walk then skips both hops.
2. The showcase should reach OrvenCMS directly. A proxy between them that appends to
   `X-Forwarded-For` is fine with #48 if it is listed on OrvenCMS; without #48 it makes the
   right-most entry the showcase: one shared bucket.
3. Before #48, `ORVEN_TRUST_PROXY=true` makes OrvenCMS believe any `X-Forwarded-For`. If anyone
   but the showcase can reach that port, they choose their own bucket. With #48, only listed
   peers are believed.

## Local development

```text
 browser ──▶ showcase (localhost:3000) ──▶ OrvenCMS (localhost:4000)
```

Defaults: no trusted proxies on either side. OrvenCMS counts every showcase sign-in under the
showcase's address, so all local users share one OrvenCMS bucket; the showcase pre-limit keys
on the browser's socket address. That is fine for one developer.

Cookies in development: `http://localhost` is a secure context in current Chromium and Firefox,
so the default `Secure` cookies of connected mode (the `__Host-` session and device cookies and
the organization cookie) work there without HTTPS. Reaching the dev server over plain HTTP by
another name (a LAN address, a container hostname) drops them: set
`ORVEN_SHOWCASE_COOKIE_SECURE=false` for that development session only. Production refuses
that setting (see "Production notes").

The connected E2E suite sets `ORVEN_SHOWCASE_TRUSTED_PROXIES=127.0.0.1,::1`, because Playwright
connects from localhost and gives each test its own `X-Forwarded-For` address.

## Unsupported topologies

| Topology                                                         | Consequence                                                                     |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A proxy hop that is not listed (CDN, second proxy)               | the unlisted hop is taken as the visitor: one bucket per edge (shared)          |
| OrvenCMS reachable by others with `ORVEN_TRUST_PROXY=true`       | anyone can send a forged `X-Forwarded-For`: **spoofable** bucket (fixed by #48) |
| OrvenCMS trusting no proxy                                       | every showcase visitor counts as the showcase server: one **shared** bucket     |
| Several OrvenCMS processes without the shared store (before #49) | per-IP budget multiplies by the number of processes                             |
| A trusted-proxy entry that covers visitor addresses              | those visitors can write their own `X-Forwarded-For`: **spoofable** bucket      |

A shared bucket means one person guessing passwords blocks sign-in for every showcase user
until the window passes (F1). Users signing in again from a browser they used before (a known
device, ADR-0002) are exempt from OrvenCMS's per-IP limit and account lock in every topology.
A spoofable bucket means a guesser rotates addresses and is limited by the account lock and,
in the showcase, by its own pre-limit only as far as the showcase's own allowlist is right.

## Multiple instances

| Counter                          | Where it lives                            | Shared across replicas |
| -------------------------------- | ----------------------------------------- | ---------------------- |
| Per-IP login limit (OrvenCMS)    | process memory today; PostgreSQL with #49 | no today; yes with #49 |
| Password-change limit (OrvenCMS) | process memory today; PostgreSQL with #49 | no today; yes with #49 |
| Account lockout (OrvenCMS)       | PostgreSQL                                | yes                    |
| Known-device failures (OrvenCMS) | PostgreSQL (`known_devices`)              | yes                    |
| Showcase pre-limit (S2)          | memory of each showcase process           | no; reset on restart   |

Consequences:

- Until #49 is merged and deployed, run **one OrvenCMS process**, or put a login limit in the
  proxy (layer 1). With #49, OrvenCMS fails closed (503) if the store is unavailable: sign-ins
  stop rather than go unlimited. See the core runbook for monitoring.
- The showcase keeps sessions in cookies only, so several showcase instances behind the proxy
  are fine for sessions. Each counts its own pre-limit, so N instances allow up to N times the
  showcase budget per visitor; OrvenCMS's limits behind them do not multiply once #49 is in.

## Production notes

- `pnpm start` runs `vite preview`, which is not a hardened production server. Put a real
  reverse proxy in front of it (timeouts, body limits, header hygiene), or deploy the build to a
  proper Node.js host.
- HTTPS is required. In connected mode, `ORVEN_SHOWCASE_COOKIE_SECURE=false` stops a
  production runtime at start-up, so in production the session and known-device cookies are
  always `Secure` with the `__Host-` prefix (`__Host-orven_showcase_session`,
  `__Host-orven_showcase_device`) and the organization-preference cookie (`orven_organization`)
  is `Secure` without a prefix (`SECURITY.md`, F7). The UI's `sidebar_state` cookie is set by
  browser script, holds only the sidebar's open state, and is neither `Secure` nor `HttpOnly`.
  A production runtime is any `vite build` output (what `pnpm start` serves), even one built
  with `NODE_ENV=development`, or any process with `NODE_ENV=production`. Terminate TLS at the
  proxy and keep the proxy-to-showcase hop on a private network. Demo mode has no accounts and
  its cookies are never `Secure` (`SECURITY.md`); a production server runs it only when
  `ORVEN_SHOWCASE_MODE=demo` is set explicitly.
- Content-Security-Policy and frame protection: the showcase sends an enforced policy with a
  per-request nonce, `frame-ancestors 'none'` and `X-Frame-Options: DENY` (`SECURITY.md`,
  "Content-Security-Policy"). The proxy must pass these headers through unchanged and must not
  add a second, looser policy or strip the nonce. If OrvenCMS media is served from another
  origin than `ORVEN_API_URL` (the API's `ORVEN_PUBLIC_URL`, a CDN), list it in
  `ORVEN_SHOWCASE_MEDIA_ORIGINS`, or those images are blocked. Check the response headers of
  the deployed site and the browser console for violations.
- Only self-hosted OrvenCMS is supported (`AUTHENTICATION.md`).
