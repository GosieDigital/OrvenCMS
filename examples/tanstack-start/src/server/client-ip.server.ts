import { BlockList, isIPv4, isIPv6 } from 'node:net';

/**
 * The visitor's address behind explicitly trusted reverse proxies (Phase 3A.2, S2).
 *
 * The same rules as OrvenCMS's resolver (core ADR 0018 and `apps/server/src/client-ip.ts`), kept
 * as a copy because the showcase is a client of OrvenCMS and imports only `@orven/sdk`:
 * `X-Forwarded-For` is read only when the socket peer is in `ORVEN_SHOWCASE_TRUSTED_PROXIES`,
 * then walked from the right; the first address that is not a trusted proxy is the visitor.
 * Everything to its left is client-controlled and never looked at. There is no implicit trust:
 * no default list, no private ranges, no "trust everything" switch.
 */

/** Address used when the client IP cannot be determined: one shared, strict bucket. */
export const UNKNOWN_CLIENT_IP = 'unknown';

/** Hops walked at most. A longer all-trusted chain resolves to the last hop walked. */
export const MAX_FORWARDED_HOPS = 20;

/**
 * Longest part of `X-Forwarded-For` parsed. Only the right-most part of a longer value is read
 * (from the first comma inside it): the hops a trusted proxy appends are on the right, and a
 * client padding the left cannot move the result to another bucket.
 */
export const MAX_FORWARDED_LENGTH = 2048;

/**
 * Shortest prefix accepted per family. A wider range is almost certainly a mistake (an IPv4 /1
 * pair covers every address), and the trust-all that U1 forbids can be spelled that way.
 */
export const MIN_PREFIX = { ipv4: 8, ipv6: 16 } as const;

/** IPv4-mapped IPv6 space. Node's BlockList matches IPv4 peers against IPv6 rules covering it. */
const MAPPED_V4 = new BlockList();
MAPPED_V4.addSubnet('::ffff:0:0', 96, 'ipv6');

export type IpFamily = 'ipv4' | 'ipv6';

export interface ParsedIp {
  address: string;
  family: IpFamily;
}

/**
 * Strictly parses one IP address. Accepts plain IPv4 dotted quads and IPv6.
 * IPv6 is returned in one canonical spelling, and IPv4-mapped IPv6 (dotted or
 * hex) is unwrapped to IPv4. Rejects ports, brackets, zone ids, host names and
 * anything with surrounding text.
 */
export function parseIp(raw: string): ParsedIp | null {
  if (raw.length === 0 || raw.length > 45 || raw !== raw.trim()) return null;
  if (isIPv4(raw)) return { address: raw, family: 'ipv4' };
  // Zone ids (fe80::1%eth0) are local to a host and never valid here.
  if (raw.includes('%') || !isIPv6(raw)) return null;
  const address = canonicalIpv6(raw);
  if (address === null) return null;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mapped?.[1] && mapped[2]) {
    const high = Number.parseInt(mapped[1], 16);
    const low = Number.parseInt(mapped[2], 16);
    const quad = [high >> 8, high & 255, low >> 8, low & 255].join('.');
    return { address: quad, family: 'ipv4' };
  }
  return { address, family: 'ipv6' };
}

/**
 * One spelling per IPv6 address: lower case, no leading zeros, the longest zero run compressed
 * (the WHATWG URL serializer, which matches RFC 5952 for these). The address is the pre-limit
 * bucket key, so `2001:DB8:0::1` and `2001:db8::1` must not count as two visitors.
 */
function canonicalIpv6(raw: string): string | null {
  try {
    const host = new URL(`http://[${raw}]/`).hostname;
    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : null;
  } catch {
    return null;
  }
}

export interface TrustedProxies {
  /** True when the address is one of the configured proxies. */
  contains: (address: ParsedIp) => boolean;
  /** The configured entries, normalized, for logs and diagnostics. */
  readonly entries: readonly string[];
}

/** Raised for an invalid `ORVEN_SHOWCASE_TRUSTED_PROXIES` entry; the message names it. */
export class TrustedProxyConfigError extends Error {
  constructor(entry: string, reason: string) {
    super(`invalid trusted proxy "${entry}": ${reason}`);
    this.name = 'TrustedProxyConfigError';
  }
}

/**
 * Builds the allowlist from IP addresses and CIDR ranges (`10.0.0.5`,
 * `10.0.0.0/24`, `2001:db8::/32`). An empty list trusts no proxy. Invalid
 * entries throw: a typo must never widen or silently drop trust.
 */
export function parseTrustedProxies(entries: readonly string[]): TrustedProxies {
  const list = new BlockList();
  const normalized: string[] = [];
  for (const entry of entries) {
    const slash = entry.indexOf('/');
    const addressPart = slash === -1 ? entry : entry.slice(0, slash);
    const ip = parseIp(addressPart);
    if (!ip) throw new TrustedProxyConfigError(entry, 'not an IP address or CIDR range');
    const max = ip.family === 'ipv4' ? 32 : 128;
    let prefix = max;
    if (slash !== -1) {
      const prefixPart = entry.slice(slash + 1);
      if (!/^\d{1,3}$/.test(prefixPart)) {
        throw new TrustedProxyConfigError(entry, 'prefix length must be a number');
      }
      // An IPv4-mapped address with an IPv6 prefix would change meaning when unwrapped.
      if (ip.family === 'ipv4' && addressPart !== ip.address) {
        throw new TrustedProxyConfigError(entry, 'write IPv4 ranges in IPv4 notation');
      }
      prefix = Number(prefixPart);
      if (prefix > max) {
        throw new TrustedProxyConfigError(entry, `prefix length must be at most ${String(max)}`);
      }
    }
    // Trusting everything is the implicit trust U1 forbids, even when written out.
    if (prefix === 0) {
      throw new TrustedProxyConfigError(entry, 'a /0 range would trust every address');
    }
    if (prefix < MIN_PREFIX[ip.family]) {
      throw new TrustedProxyConfigError(
        entry,
        `prefix length must be at least ${String(MIN_PREFIX[ip.family])}`,
      );
    }
    // An IPv6 range that overlaps the IPv4-mapped space would also trust IPv4 peers (all of
    // them for ::ffff:0:0/96), under a rule that does not look like IPv4.
    if (ip.family === 'ipv6') {
      const range = new BlockList();
      range.addSubnet(ip.address, prefix, 'ipv6');
      const overlaps =
        prefix <= 96 ? range.check('::ffff:0:0', 'ipv6') : MAPPED_V4.check(ip.address, 'ipv6');
      if (overlaps) {
        throw new TrustedProxyConfigError(entry, 'write IPv4 ranges in IPv4 notation');
      }
    }
    list.addSubnet(ip.address, prefix, ip.family);
    normalized.push(`${ip.address}/${String(prefix)}`);
  }
  return {
    entries: normalized,
    contains: (address) => normalized.length > 0 && list.check(address.address, address.family),
  };
}

/**
 * Resolves the client IP from the socket peer and the `X-Forwarded-For` value.
 *
 * - Unknown or unparsable peer: {@link UNKNOWN_CLIENT_IP} (headers are ignored).
 * - Peer is not a trusted proxy: the peer (headers are ignored, so they cannot spoof).
 * - Peer is trusted: walk `X-Forwarded-For` from the right; the first entry that
 *   is not a trusted proxy is the client. A missing header or a malformed entry
 *   stops the walk at the last trusted hop, which is then used: it is the
 *   address we know delivered the request. Of an over-long value only the
 *   right-most {@link MAX_FORWARDED_LENGTH} characters are read.
 */
export function resolveClientIp(
  peer: string | undefined,
  forwardedFor: string | undefined,
  trusted: TrustedProxies,
): string {
  const peerIp = peer === undefined ? null : parseIp(peer);
  if (!peerIp) return UNKNOWN_CLIENT_IP;
  if (!trusted.contains(peerIp)) return peerIp.address;
  if (forwardedFor === undefined) return peerIp.address;

  let value = forwardedFor;
  if (value.length > MAX_FORWARDED_LENGTH) {
    // Keep the right-most part, from its first comma, so no partial entry is read.
    const tail = value.slice(-MAX_FORWARDED_LENGTH);
    const comma = tail.indexOf(',');
    value = comma === -1 ? '' : tail.slice(comma + 1);
  }

  let current = peerIp;
  const hops = value.split(',');
  for (let walked = 0; walked < MAX_FORWARDED_HOPS; walked++) {
    const raw = hops.pop();
    if (raw === undefined) break;
    const next = parseIp(raw.trim());
    if (!next) break;
    current = next;
    if (!trusted.contains(next)) return next.address;
  }
  return current.address;
}
