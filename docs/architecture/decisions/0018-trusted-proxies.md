# 0018 – Trusted reverse proxies for client IPs

- Status: Accepted
- Date: 2026-12-12
- Resolves: owner decision U1 (Phase 3A.2 security decisions), the client-IP part of SEC-05
- Related: [0010](0010-setup-and-admin-authentication.md) (sign-in limits), D10 (shared rate-limit
  store, separate ADR)

## Context

The login, setup and password-change limiters key on the client IP. Until now
`ORVEN_TRUST_PROXY=true` made the server take the right-most `X-Forwarded-For` entry from **any**
peer. If a client could reach the server directly while the flag was set (a published container
port, a misrouted load balancer, a second network path), it chose its own rate-limit bucket with
one header and the per-IP limit no longer limited anything. With the flag off, every client behind
a real proxy shared the proxy's single bucket. The flag also allowed only one proxy hop.

The owner accepted U1: explicit IP/CIDR allowlist, no implicit trust of `X-Forwarded-For`, no
automatic trust of private ranges, headers only from a trusted peer, multi-hop support, strict
parsing, safe handling of unknown addresses and no permissive default.

## Decision

### Configuration

- `ORVEN_TRUSTED_PROXIES`: comma-separated IP addresses and CIDR ranges, IPv4 and IPv6
  (`10.0.0.5`, `10.0.0.0/24`, `2001:db8::/32`). **Default: empty, so no proxy is trusted.**
- Each entry is parsed strictly at start-up. A host name, a port, brackets, a zone id, a prefix
  longer than the family allows or a `/0` range (`0.0.0.0/0`, `::/0`) stops the server with a
  configuration error naming the entry. A typo never widens trust and is never silently dropped.
- Ranges wider than `/8` (IPv4) or `/16` (IPv6) are refused, so "trust everything" cannot be
  written as two halves (`0.0.0.0/1,128.0.0.0/1`). An IPv6 range that overlaps the
  IPv4-mapped space `::ffff:0:0/96` is refused too: Node's matcher applies it to IPv4 peers, so
  `::ffff:0:0/96` would trust every IPv4 address. IPv4 ranges must be written in IPv4 notation.
  (Phase 3A.3 review finding.)
- Private, loopback and link-local ranges get no special treatment: they are trusted only if
  listed.
- `ORVEN_TRUST_PROXY=true` (or `1`) is **refused at start-up** with an error that points to
  `ORVEN_TRUSTED_PROXIES`. It trusted every peer, and mapping it to any list would be a guess.
  `ORVEN_TRUST_PROXY=false` is still accepted and has no effect, so existing `false` settings keep
  working.

### Resolution (`apps/server/src/client-ip.ts`)

1. The socket peer address is parsed (IPv4-mapped IPv6 such as `::ffff:10.0.0.5` or
   `::ffff:a00:5` is unwrapped). If it is missing or invalid, the client IP is the single bucket
   `unknown`, and headers are ignored. Every address, the peer and each `X-Forwarded-For` entry,
   is used in one canonical spelling (IPv6 lower case and compressed, as RFC 5952), so
   `2001:DB8:0::1` and `2001:db8::1` share one bucket.
2. If the peer is **not** a trusted proxy, the peer is the client. `X-Forwarded-For` is ignored,
   so a directly connected client cannot spoof its address.
3. If the peer is trusted, `X-Forwarded-For` (all header lines, as joined by the HTTP layer) is
   walked **from the right**. Each trusted entry means the entry to its left was appended by a proxy
   we trust. The first entry that is not a trusted proxy is the client. Entries further left are
   client-controlled and never read.
4. The walk stops at the last trusted hop, which is then used as the client IP, when the header is
   missing or empty, an entry is malformed (ports, brackets, text, empty entries), or 20 hops were
   walked. That address is one we know delivered the request. Of a header longer than 2048
   characters only the right-most 2048 are read, from the first comma inside them: the hops our
   proxies append are on the right, so a client padding the header cannot move itself into the
   proxy's bucket. (Before the Phase 3A.3 fix, an over-long header resolved to the proxy itself.)
5. Only `X-Forwarded-For` is read. `Forwarded` (RFC 7239) and `X-Real-IP` are ignored.
6. A proxy that appends `address:port` produces malformed entries, so every client behind it
   resolves to the proxy and shares one bucket. Configure proxies to append the bare address.

### What this does not change

- Limits, windows and lockout semantics stay as they are. The limiter store is decided by D10.
- Account lockout and the known-device counters key on the account and device, not on the IP.
- Proxy-level rate limits remain recommended as an additional layer, not a replacement.
- Each IPv6 address is its own bucket. A client that controls a whole prefix (commonly a `/64`)
  can still rotate addresses within it. Per-account lockout and the known-device counters do not
  depend on the address; grouping IPv6 clients by prefix is not implemented.

## Consequences

- Operators behind a proxy must list it. Docker deployments list the address the proxy connects
  from (for a proxy on the host, the compose network gateway, e.g. from
  `docker network inspect`), not `127.0.0.1`. A missing entry fails safe: clients share the
  proxy's bucket, which limits more, not less. An over-broad entry does not: the compose gateway
  also relays every other local connection to the published port, so that port must stay bound
  to `127.0.0.1` with only the proxy connecting to it.
- Deployments with `ORVEN_TRUST_PROXY=true` stop at start-up until they are migrated. This is a
  deliberate breaking configuration change, listed in the changelog.
- The integration test harness lists `127.0.0.1,::1`, because it acts as its own proxy.

## Threat model

| Threat                                                                                   | Handling                                                   |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Client connects directly and sends `X-Forwarded-For`                                     | Peer not trusted: header ignored                           |
| Client behind the proxy prepends fake entries                                            | Walk from the right stops at the first untrusted entry     |
| Client puts a trusted proxy's address in its header                                      | Only reachable if every hop to its right is trusted        |
| Malformed or huge header to confuse parsing                                              | Strict parsing, 2048-character and 20-hop bounds           |
| Operator typo or "trust everything" (`0.0.0.0/0`, `*`, `::ffff:0:0/96`, two `/1` halves) | Start-up error                                             |
| Client pads the header to reach the proxy's bucket                                       | Only the right-most 2048 characters are read               |
| Peer address unavailable (non-Node adapter, tests)                                       | One shared `unknown` bucket (stricter, not looser)         |
| A trusted proxy is compromised                                                           | Out of scope: it can choose any client IP, as with any XFF |

## Verification

- Unit tests (`client-ip.test.ts`, `config.test.ts`): trusted, untrusted, spoofed, multi-hop,
  malformed, missing, over-long, hop bound, IPv6 and IPv4-mapped peers, config refusals.
- Integration test (`tests/integration/src/trusted-proxies.test.ts`): against the real server and
  PostgreSQL, rotating a spoofed `X-Forwarded-For` from an untrusted peer still hits the per-IP
  login limit; behind a trusted proxy each forwarded client has its own budget and the
  client-supplied left-most entry is ignored.
- Mutation checks: reading the header from untrusted peers, taking the left-most entry, accepting
  `/0`, relaxing parsing and stopping after one hop each make tests fail. Phase 3A.3 added:
  dropping the IPv4-mapped overlap check, the minimum prefix or the right-most truncation each
  make tests fail.

## Rollback

Revert the change. Note that the old `ORVEN_TRUST_PROXY=true` behaviour trusts any peer; do not
re-enable it on a server that clients can reach directly.
