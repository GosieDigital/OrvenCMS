import { describe, expect, it } from 'vitest';
import { UNKNOWN_CLIENT_IP } from '../client-ip.server';
import { createSignInLimiter, visitorKey } from './signin-limit.server';

function setup(options: { limit?: number; windowMs?: number; maxKeys?: number } = {}) {
  let clock = 1_000_000;
  const limiter = createSignInLimiter({
    limit: options.limit ?? 3,
    windowMs: options.windowMs ?? 60_000,
    ...(options.maxKeys !== undefined && { maxKeys: options.maxKeys }),
    now: () => clock,
  });
  return { limiter, advance: (ms: number) => (clock += ms) };
}

describe('visitorKey', () => {
  it('keeps IPv4, groups IPv6 by /64 and refuses anything else', () => {
    expect(visitorKey('203.0.113.9')).toBe('203.0.113.9');
    expect(visitorKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(visitorKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(visitorKey('2001:DB8:0:0:1::')).toBe('2001:db8:0:0::/64');
    expect(visitorKey('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
    expect(visitorKey('::1')).toBe('0:0:0:0::/64');
    for (const bad of ['', 'nope', '2001:db8::1::2', UNKNOWN_CLIENT_IP]) {
      expect(visitorKey(bad)).toBe(UNKNOWN_CLIENT_IP);
    }
  });
});

describe('sign-in pre-limit', () => {
  it('lets a visitor through up to the limit, then refuses with Retry-After', () => {
    const { limiter } = setup();
    for (let i = 0; i < 3; i += 1) expect(limiter.reserve('203.0.113.1').ok).toBe(true);
    const refused = limiter.reserve('203.0.113.1');
    expect(refused).toEqual({ ok: false, retryAfterSeconds: 60, bucket: 'visitor' });
    expect(limiter.metrics()).toMatchObject({ allowed: 3, limited: 1 });
  });

  it('keeps visitors apart', () => {
    const { limiter } = setup({ limit: 1 });
    expect(limiter.reserve('203.0.113.1').ok).toBe(true);
    expect(limiter.reserve('203.0.113.1').ok).toBe(false);
    expect(limiter.reserve('203.0.113.2').ok).toBe(true);
  });

  it('gives the slot back after a successful sign-in, once', () => {
    const { limiter } = setup({ limit: 1 });
    const first = limiter.reserve('203.0.113.1');
    if (!first.ok) throw new Error('expected a slot');
    first.release();
    first.release();
    const second = limiter.reserve('203.0.113.1');
    expect(second.ok).toBe(true);
    expect(limiter.reserve('203.0.113.1').ok).toBe(false);
    expect(limiter.metrics().refunded).toBe(1);
  });

  it('does not let a late refund raise the next window', () => {
    const { limiter, advance } = setup({ limit: 1 });
    const old = limiter.reserve('203.0.113.1');
    if (!old.ok) throw new Error('expected a slot');
    advance(60_000);
    expect(limiter.reserve('203.0.113.1').ok).toBe(true);
    old.release();
    expect(limiter.reserve('203.0.113.1').ok).toBe(false);
    // Nothing was given back, and the metrics say so.
    expect(limiter.metrics().refunded).toBe(0);
  });

  it('counts concurrent attempts before any of them finishes', () => {
    const { limiter } = setup({ limit: 3 });
    const results = Array.from({ length: 10 }, () => limiter.reserve('203.0.113.1'));
    expect(results.filter((r) => r.ok)).toHaveLength(3);
  });

  it('starts a new window when the old one ends', () => {
    const { limiter, advance } = setup({ limit: 1 });
    expect(limiter.reserve('203.0.113.1').ok).toBe(true);
    expect(limiter.reserve('203.0.113.1').ok).toBe(false);
    advance(60_000);
    expect(limiter.reserve('203.0.113.1').ok).toBe(true);
  });

  it('puts visitors without a known address into one shared bucket', () => {
    const { limiter } = setup({ limit: 2 });
    expect(limiter.reserve(UNKNOWN_CLIENT_IP).ok).toBe(true);
    expect(limiter.reserve(UNKNOWN_CLIENT_IP).ok).toBe(true);
    expect(limiter.reserve(UNKNOWN_CLIENT_IP)).toMatchObject({ ok: false, bucket: 'unknown' });
    expect(limiter.metrics().unknownVisitor).toBe(2);
  });

  it('evicts the oldest visitor when the table is full, never sharing one bucket', () => {
    const { limiter, advance } = setup({ limit: 1, maxKeys: 2 });
    limiter.reserve('203.0.113.1');
    limiter.reserve('203.0.113.2');
    // A new visitor still gets their own budget; the oldest entry makes room.
    expect(limiter.reserve('203.0.113.3').ok).toBe(true);
    expect(limiter.reserve('203.0.113.3')).toMatchObject({ ok: false, bucket: 'visitor' });
    expect(limiter.reserve('203.0.113.4').ok).toBe(true);
    expect(limiter.metrics()).toMatchObject({ evicted: 2, tracked: 2 });
    // Expired visitors make room without evictions.
    advance(60_000);
    expect(limiter.reserve('203.0.113.6')).toMatchObject({ ok: true });
    expect(limiter.metrics()).toMatchObject({ evicted: 2, tracked: 1 });
  });

  it('never evicts the shared unknown bucket', () => {
    const { limiter } = setup({ limit: 1, maxKeys: 2 });
    limiter.reserve(UNKNOWN_CLIENT_IP);
    limiter.reserve('203.0.113.1');
    limiter.reserve('203.0.113.2');
    limiter.reserve('203.0.113.3');
    expect(limiter.reserve(UNKNOWN_CLIENT_IP)).toMatchObject({ ok: false, bucket: 'unknown' });
  });

  it('groups IPv6 visitors by /64, so one host cannot rotate its addresses', () => {
    const { limiter } = setup({ limit: 2 });
    expect(limiter.reserve('2001:db8:1:2::1').ok).toBe(true);
    expect(limiter.reserve('2001:db8:1:2:ffff:ffff:ffff:fffe').ok).toBe(true);
    expect(limiter.reserve('2001:0db8:0001:0002:0:0:0:9')).toMatchObject({
      ok: false,
      bucket: 'visitor',
    });
    // Another /64 has its own budget.
    expect(limiter.reserve('2001:db8:1:3::1').ok).toBe(true);
  });
});
