import { RateLimitError } from '@orven/core';
import { describe, expect, it } from 'vitest';
import { createRateLimiter } from './security.js';

describe('rate limiter', () => {
  it('limits hits per key within the window', () => {
    let time = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => time });
    limiter.hit('login-ip:1.2.3.4');
    limiter.hit('login-ip:1.2.3.4');
    expect(() => limiter.hit('login-ip:1.2.3.4')).toThrow(RateLimitError);
    time = 1000;
    expect(() => limiter.hit('login-ip:1.2.3.4')).not.toThrow();
  });

  it('evicts the oldest window when full instead of refusing everyone', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 3 });
    for (const ip of ['a', 'b', 'c', 'd', 'e']) {
      // New keys are always admitted, even with the table full.
      expect(() => limiter.hit(`login-ip:${ip}`)).not.toThrow();
    }
    // The most recent keys are still tracked.
    expect(() => limiter.hit('login-ip:e')).toThrow(RateLimitError);
  });

  it('keeps key classes apart, so flooding one cannot evict another', () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, now: () => 0, maxKeys: 2 });
    limiter.hit('login-email:victim@example.com');
    for (let index = 0; index < 50; index += 1) limiter.hit(`login-ip:10.0.0.${String(index)}`);
    expect(() => limiter.hit('login-email:victim@example.com')).toThrow(RateLimitError);
  });

  it('refunds a hit of the current window only', () => {
    let time = 0;
    const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => time });
    limiter.hit('login-ip:a');
    limiter.refund('login-ip:a');
    limiter.hit('login-ip:a');
    limiter.hit('login-ip:a');
    expect(() => limiter.hit('login-ip:a')).toThrow(RateLimitError);
    // Refunding never goes below zero or into another window.
    limiter.refund('login-ip:b');
    limiter.hit('login-ip:b');
    limiter.hit('login-ip:b');
    expect(() => limiter.hit('login-ip:b')).toThrow(RateLimitError);
    time = 1000;
    limiter.refund('login-ip:a');
    limiter.hit('login-ip:a');
    limiter.hit('login-ip:a');
    expect(() => limiter.hit('login-ip:a')).toThrow(RateLimitError);
  });
});
