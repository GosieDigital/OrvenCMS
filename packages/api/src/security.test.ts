import { RateLimitError, ServiceUnavailableError, type RateLimitStore } from '@orven/core';
import { describe, expect, it, vi } from 'vitest';
import { createMemoryRateLimitStore, createRateLimiter, type RateLimitEvent } from './security.js';

describe('rate limiter policy', () => {
  it('limits hits per key within the window', async () => {
    let time = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => time });
    await limiter.hit('login-ip:1.2.3.4');
    await limiter.hit('login-ip:1.2.3.4');
    await expect(limiter.hit('login-ip:1.2.3.4')).rejects.toThrow(RateLimitError);
    time = 1000;
    await expect(limiter.hit('login-ip:1.2.3.4')).resolves.toBeUndefined();
  });

  it('answers with the seconds until the window ends', async () => {
    let time = 0;
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => time });
    await limiter.hit('login-ip:a');
    time = 15_500;
    const error = await limiter.hit('login-ip:a').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfterSeconds).toBe(45);
  });

  it('refunds a hit of the current window only', async () => {
    let time = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => time });
    await limiter.hit('login-ip:a');
    await limiter.refund('login-ip:a');
    await limiter.hit('login-ip:a');
    await limiter.hit('login-ip:a');
    await expect(limiter.hit('login-ip:a')).rejects.toThrow(RateLimitError);
    // Refunding never goes below zero or into another window.
    await limiter.refund('login-ip:b');
    await limiter.hit('login-ip:b');
    await limiter.hit('login-ip:b');
    await expect(limiter.hit('login-ip:b')).rejects.toThrow(RateLimitError);
    time = 1000;
    await limiter.refund('login-ip:a');
    await limiter.hit('login-ip:a');
    await limiter.hit('login-ip:a');
    await expect(limiter.hit('login-ip:a')).rejects.toThrow(RateLimitError);
  });

  it('resets a key', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
    await limiter.hit('login-ip:a');
    await limiter.reset('login-ip:a');
    await expect(limiter.hit('login-ip:a')).resolves.toBeUndefined();
  });

  it('counts concurrent hits without losing any', async () => {
    const limiter = createRateLimiter({ limit: 10, windowMs: 60_000, now: () => 0 });
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () => limiter.hit('login-ip:burst')),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(10);
  });

  it('reports refused hits without the key', async () => {
    const events: RateLimitEvent[] = [];
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 60_000,
      now: () => 0,
      onEvent: (event) => events.push(event),
    });
    await limiter.hit('login-ip:203.0.113.7');
    await expect(limiter.hit('login-ip:203.0.113.7')).rejects.toThrow(RateLimitError);
    expect(events).toEqual([{ type: 'limited', keyClass: 'login-ip', retryAfterSeconds: 60 }]);
    expect(JSON.stringify(events)).not.toContain('203.0.113.7');
  });
});

describe('rate limiter failure policy (D10)', () => {
  const broken = (failing: Partial<Record<keyof RateLimitStore, boolean>>): RateLimitStore => {
    const memory = createMemoryRateLimitStore({ now: () => 0 });
    const fail = () => Promise.reject(new Error('connection refused'));
    return {
      increment: failing.increment ? fail : (key, windowMs) => memory.increment(key, windowMs),
      decrement: failing.decrement ? fail : (key) => memory.decrement(key),
      delete: failing.delete ? fail : (key) => memory.delete(key),
    };
  };

  it('fails a hit closed with 503 when the store cannot count, never letting it through', async () => {
    const onEvent = vi.fn();
    const limiter = createRateLimiter({
      limit: 100,
      windowMs: 60_000,
      store: broken({ increment: true }),
      onEvent,
    });
    const error = await limiter.hit('login-ip:a').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ServiceUnavailableError);
    expect((error as ServiceUnavailableError).retryAfterSeconds).toBe(5);
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'store_failed', keyClass: 'login-ip', operation: 'hit' }),
    );
  });

  it('keeps the hit counted when a refund fails (partial failure is stricter)', async () => {
    const onEvent = vi.fn();
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 60_000,
      store: broken({ decrement: true }),
      onEvent,
    });
    await limiter.hit('login-ip:a');
    await expect(limiter.refund('login-ip:a')).resolves.toBeUndefined();
    await expect(limiter.hit('login-ip:a')).rejects.toThrow(RateLimitError);
    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'store_failed', operation: 'refund' }),
    );
  });

  it('keeps the window when a reset fails', async () => {
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 60_000,
      store: broken({ delete: true }),
    });
    await limiter.hit('login-ip:a');
    await expect(limiter.reset('login-ip:a')).resolves.toBeUndefined();
    await expect(limiter.hit('login-ip:a')).rejects.toThrow(RateLimitError);
  });

  it('is not changed by a throwing monitoring hook', async () => {
    const limiter = createRateLimiter({
      limit: 1,
      windowMs: 60_000,
      now: () => 0,
      onEvent: () => {
        throw new Error('metrics down');
      },
    });
    await limiter.hit('login-ip:a');
    await expect(limiter.hit('login-ip:a')).rejects.toThrow(RateLimitError);
  });
});

describe('in-memory store', () => {
  it('evicts the oldest window when full instead of refusing everyone', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 3 });
    for (const ip of ['a', 'b', 'c', 'd', 'e']) {
      // New keys are always admitted, even with the table full.
      await expect(limiter.hit(`login-ip:${ip}`)).resolves.toBeUndefined();
    }
    // The most recent keys are still tracked.
    await expect(limiter.hit('login-ip:e')).rejects.toThrow(RateLimitError);
  });

  it('keeps key classes apart, so flooding one cannot evict another', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 2 });
    await limiter.hit('password:victim');
    for (let index = 0; index < 50; index += 1) {
      await limiter.hit(`login-ip:10.0.0.${String(index)}`);
    }
    await expect(limiter.hit('password:victim')).rejects.toThrow(RateLimitError);
  });

  it('can be shared by several limiters (one store, separate keys)', async () => {
    const store = createMemoryRateLimitStore({ now: () => 0 });
    const first = createRateLimiter({ limit: 2, windowMs: 60_000, store });
    const second = createRateLimiter({ limit: 2, windowMs: 60_000, store });
    await first.hit('login-ip:a');
    await second.hit('login-ip:a');
    await expect(first.hit('login-ip:a')).rejects.toThrow(RateLimitError);
  });
});
