import { describe, expect, it } from 'vitest';
import {
  MAX_FORWARDED_HOPS,
  MAX_FORWARDED_LENGTH,
  parseIp,
  parseTrustedProxies,
  resolveClientIp,
  TrustedProxyConfigError,
  UNKNOWN_CLIENT_IP,
} from './client-ip.js';

const none = parseTrustedProxies([]);
const proxy = parseTrustedProxies(['10.0.0.5']);
const chain = parseTrustedProxies(['10.0.0.0/24', '2001:db8::/32']);

describe('parseIp', () => {
  it('accepts plain IPv4 and IPv6 and unwraps IPv4-mapped IPv6', () => {
    expect(parseIp('203.0.113.7')).toEqual({ address: '203.0.113.7', family: 'ipv4' });
    expect(parseIp('2001:DB8::1')).toEqual({ address: '2001:db8::1', family: 'ipv6' });
    expect(parseIp('::ffff:203.0.113.7')).toEqual({ address: '203.0.113.7', family: 'ipv4' });
  });

  it('gives each IPv6 address one spelling, so a client cannot split its rate-limit bucket', () => {
    for (const spelling of [
      '2001:db8::1',
      '2001:DB8::1',
      '2001:db8:0:0::1',
      '2001:0db8:0000:0000:0000:0000:0000:0001',
    ]) {
      expect(parseIp(spelling)).toEqual({ address: '2001:db8::1', family: 'ipv6' });
    }
    expect(parseIp('0:0:0:0:0:0:0:1')).toEqual({ address: '::1', family: 'ipv6' });
    expect(parseIp('2001:db8:0:1:0:0:0:1')).toEqual({ address: '2001:db8:0:1::1', family: 'ipv6' });
  });

  it('unwraps IPv4-mapped IPv6 in any spelling', () => {
    for (const spelling of ['::ffff:203.0.113.7', '::FFFF:203.0.113.7', '::ffff:cb00:7107']) {
      expect(parseIp(spelling)).toEqual({ address: '203.0.113.7', family: 'ipv4' });
    }
    // Only the ::ffff:0:0/96 space is IPv4; NAT64 and other embeddings stay IPv6.
    expect(parseIp('64:ff9b::203.0.113.7')).toEqual({
      address: '64:ff9b::cb00:7107',
      family: 'ipv6',
    });
  });

  it.each([
    '',
    ' 203.0.113.7',
    '203.0.113.7 ',
    '203.0.113.7:8080',
    '[2001:db8::1]',
    '[2001:db8::1]:443',
    'fe80::1%eth0',
    '203.0.113',
    '203.0.113.256',
    '0203.0.113.7',
    'localhost',
    'unknown',
    '_hidden',
    '1.2.3.4, 5.6.7.8',
    'a'.repeat(100),
  ])('rejects %j', (raw) => {
    expect(parseIp(raw)).toBeNull();
  });
});

describe('parseTrustedProxies', () => {
  it('trusts nothing when empty', () => {
    expect(none.entries).toEqual([]);
    expect(none.contains({ address: '127.0.0.1', family: 'ipv4' })).toBe(false);
    expect(none.contains({ address: '10.0.0.1', family: 'ipv4' })).toBe(false);
  });

  it('matches single addresses and CIDR ranges of both families', () => {
    expect(chain.entries).toEqual(['10.0.0.0/24', '2001:db8::/32']);
    expect(chain.contains({ address: '10.0.0.200', family: 'ipv4' })).toBe(true);
    expect(chain.contains({ address: '10.0.1.1', family: 'ipv4' })).toBe(false);
    expect(chain.contains({ address: '2001:db8:ffff::1', family: 'ipv6' })).toBe(true);
    expect(chain.contains({ address: '2001:db9::1', family: 'ipv6' })).toBe(false);
    expect(proxy.contains({ address: '10.0.0.5', family: 'ipv4' })).toBe(true);
    expect(proxy.contains({ address: '10.0.0.6', family: 'ipv4' })).toBe(false);
  });

  it('does not trust private ranges implicitly', () => {
    for (const address of ['10.1.2.3', '172.16.0.1', '192.168.1.1', '127.0.0.1']) {
      expect(proxy.contains({ address, family: 'ipv4' })).toBe(false);
    }
    expect(proxy.contains({ address: '::1', family: 'ipv6' })).toBe(false);
  });

  it.each([
    ['*', /not an IP/],
    ['all', /not an IP/],
    ['10.0.0.0/', /prefix length/],
    ['10.0.0.0/33', /at most 32/],
    ['2001:db8::/129', /at most 128/],
    ['10.0.0.0/8/8', /prefix length/],
    ['10.0.0.0/-1', /prefix length/],
    ['0.0.0.0/0', /every address/],
    ['::/0', /every address/],
    ['::ffff:10.0.0.0/104', /IPv4 notation/],
    // Spellings of "trust every IPv4 peer" that are not /0.
    ['::ffff:0:0/96', /IPv4 notation/],
    ['::ffff:a00:0/104', /IPv4 notation/],
    ['::/1', /at least 16/],
    ['::/8', /at least 16/],
    ['::/80', /IPv4 notation/],
    ['0.0.0.0/1', /at least 8/],
    ['128.0.0.0/1', /at least 8/],
    ['10.0.0.0/7', /at least 8/],
    ['proxy.internal', /not an IP/],
  ])('refuses %j', (entry, message) => {
    expect(() => parseTrustedProxies([entry])).toThrow(TrustedProxyConfigError);
    expect(() => parseTrustedProxies([entry])).toThrow(message);
  });
});

describe('resolveClientIp', () => {
  it('uses the socket peer when no proxy is trusted, ignoring X-Forwarded-For', () => {
    expect(resolveClientIp('203.0.113.7', '198.51.100.1', none)).toBe('203.0.113.7');
  });

  it('ignores X-Forwarded-For from an untrusted peer (spoofing)', () => {
    expect(resolveClientIp('203.0.113.7', '198.51.100.1', proxy)).toBe('203.0.113.7');
    // Not even a "trusted" looking value from an untrusted peer is read.
    expect(resolveClientIp('203.0.113.7', '10.0.0.5', proxy)).toBe('203.0.113.7');
  });

  it('takes the entry appended by a trusted proxy', () => {
    expect(resolveClientIp('10.0.0.5', '198.51.100.1', proxy)).toBe('198.51.100.1');
  });

  it('never reads the client-controlled entries left of the first untrusted hop', () => {
    // The client sent "X-Forwarded-For: 1.1.1.1"; the proxy appended the real address.
    expect(resolveClientIp('10.0.0.5', '1.1.1.1, 198.51.100.1', proxy)).toBe('198.51.100.1');
    // A spoofed trusted-proxy address on the left does not help either.
    expect(resolveClientIp('10.0.0.5', '10.0.0.5, 198.51.100.1', proxy)).toBe('198.51.100.1');
  });

  it('walks several trusted hops (multi-hop)', () => {
    expect(resolveClientIp('10.0.0.1', '1.1.1.1, 198.51.100.1, 10.0.0.9, 10.0.0.2', chain)).toBe(
      '198.51.100.1',
    );
    expect(resolveClientIp('2001:db8::1', '198.51.100.1, 2001:db8::2', chain)).toBe('198.51.100.1');
    expect(resolveClientIp('::ffff:10.0.0.1', '198.51.100.1', chain)).toBe('198.51.100.1');
  });

  it('stops at an untrusted hop even if it is in a private range', () => {
    expect(resolveClientIp('10.0.0.5', '198.51.100.1, 192.168.1.10', proxy)).toBe('192.168.1.10');
  });

  it('uses the trusted peer when X-Forwarded-For is missing or empty', () => {
    expect(resolveClientIp('10.0.0.5', undefined, proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.5', '', proxy)).toBe('10.0.0.5');
  });

  it('stops at the last trusted hop on a malformed entry', () => {
    expect(resolveClientIp('10.0.0.5', '198.51.100.1:443', proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.5', '198.51.100.1, unknown', proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.5', '198.51.100.1,', proxy)).toBe('10.0.0.5');
    expect(resolveClientIp('10.0.0.1', '198.51.100.1, garbage, 10.0.0.2', chain)).toBe('10.0.0.2');
    expect(resolveClientIp('10.0.0.5', '[2001:db8::1]', proxy)).toBe('10.0.0.5');
  });

  it('reads only the right-most part of an over-long X-Forwarded-For', () => {
    const long = `${'198.51.100.1, '.repeat(MAX_FORWARDED_LENGTH / 10)}198.51.100.2`;
    expect(resolveClientIp('10.0.0.5', long, proxy)).toBe('198.51.100.2');
  });

  it('does not let a client pick the proxy bucket by padding the header', () => {
    const padded = `${'x'.repeat(MAX_FORWARDED_LENGTH - 8)}, 198.51.100.7`;
    expect(resolveClientIp('10.0.0.5', padded, proxy)).toBe('198.51.100.7');
    // One huge entry without a comma in the kept part: nothing to read, the trusted hop is used.
    expect(resolveClientIp('10.0.0.5', 'x'.repeat(MAX_FORWARDED_LENGTH * 2), proxy)).toBe(
      '10.0.0.5',
    );
  });

  it('accepts IPv6 ranges outside the IPv4-mapped space, and narrow IPv4 ranges', () => {
    expect(() => parseTrustedProxies(['2001:db8::/32', '10.0.0.0/8', 'fd00::/16'])).not.toThrow();
    const v6 = parseTrustedProxies(['2001:db8::/32']);
    expect(v6.contains({ address: '203.0.113.9', family: 'ipv4' })).toBe(false);
  });

  it('stores an IPv4-mapped single address as its IPv4 address, in either spelling', () => {
    // Only a single host: every mapped entry with a prefix stays refused (see above).
    expect(parseTrustedProxies(['::ffff:7f00:1']).entries).toEqual(['127.0.0.1/32']);
    expect(parseTrustedProxies(['::ffff:127.0.0.1']).entries).toEqual(['127.0.0.1/32']);
    expect(() => parseTrustedProxies(['::ffff:7f00:1/128'])).toThrow(/IPv4 notation/);
    expect(parseTrustedProxies(['2001:DB8:0::1']).entries).toEqual(['2001:db8::1/128']);
  });

  it('bounds the number of hops walked', () => {
    const hops = Array.from(
      { length: MAX_FORWARDED_HOPS + 5 },
      (_, i) => `10.0.0.${String(i + 10)}`,
    );
    const resolved = resolveClientIp('10.0.0.1', ['198.51.100.1', ...hops].join(', '), chain);
    expect(resolved).toBe(`10.0.0.${String(hops.length + 10 - MAX_FORWARDED_HOPS)}`);
  });

  it('returns one shared unknown bucket when the peer is missing or invalid', () => {
    expect(resolveClientIp(undefined, '198.51.100.1', proxy)).toBe(UNKNOWN_CLIENT_IP);
    expect(resolveClientIp('not-an-ip', '198.51.100.1', proxy)).toBe(UNKNOWN_CLIENT_IP);
  });
});
