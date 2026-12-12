import { describe, expect, it } from 'vitest';
import { UNKNOWN_CLIENT_IP } from '../client-ip.server';
import { createSignInLimiter } from './signin-limit.server';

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

  it('never goes unlimited when the table is full: new visitors share the overflow bucket', () => {
    const { limiter, advance } = setup({ limit: 2, maxKeys: 2 });
    limiter.reserve('203.0.113.1');
    limiter.reserve('203.0.113.2');
    expect(limiter.reserve('203.0.113.3').ok).toBe(true);
    expect(limiter.reserve('203.0.113.4').ok).toBe(true);
    expect(limiter.reserve('203.0.113.5')).toMatchObject({ ok: false, bucket: 'overflow' });
    expect(limiter.metrics()).toMatchObject({ overflowed: 2, tracked: 3 });
    // Expired visitors make room again.
    advance(60_000);
    expect(limiter.reserve('203.0.113.6')).toMatchObject({ ok: true });
    expect(limiter.metrics().tracked).toBe(1);
  });
});
