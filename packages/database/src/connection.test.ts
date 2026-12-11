import { describe, expect, it } from 'vitest';
import { isDatabaseUnavailableError, pingWithRetry } from './connection.js';

const withCode = (code: string, message = 'x') => Object.assign(new Error(message), { code });

describe('isDatabaseUnavailableError', () => {
  it('recognizes connection failures and server shutdowns', () => {
    for (const error of [
      withCode('ECONNREFUSED'),
      withCode('ECONNRESET'),
      withCode('57P01', 'terminating connection due to administrator command'),
      withCode('57P03', 'the database system is starting up'),
      withCode('08006'),
      withCode('53300', 'too many connections'),
      new Error('Connection terminated unexpectedly'),
      new Error('timeout exceeded when trying to connect'),
      new Error('wrapped', { cause: withCode('ECONNREFUSED') }),
      new AggregateError([withCode('ECONNREFUSED'), withCode('ECONNREFUSED')]),
    ]) {
      expect(isDatabaseUnavailableError(error), String(error)).toBe(true);
    }
  });

  it('does not hide statement errors as outages', () => {
    for (const error of [
      withCode('23505', 'duplicate key'),
      withCode('42P01', 'relation does not exist'),
      withCode('57014', 'canceling statement due to statement timeout'),
      new Error('boom'),
      null,
      'ECONNREFUSED',
    ]) {
      expect(isDatabaseUnavailableError(error), String(error)).toBe(false);
    }
  });
});

describe('pingWithRetry', () => {
  it('retries only outages, with bounded exponential backoff', async () => {
    const delays: number[] = [];
    let calls = 0;
    await pingWithRetry(
      {
        ping: () => {
          calls += 1;
          return calls < 4 ? Promise.reject(withCode('ECONNREFUSED')) : Promise.resolve();
        },
      },
      {
        attempts: 5,
        initialDelayMs: 100,
        maxDelayMs: 300,
        sleep: (ms) => {
          delays.push(ms);
          return Promise.resolve();
        },
      },
    );
    expect(calls).toBe(4);
    expect(delays).toEqual([100, 200, 300]);
  });

  it('gives up after the last attempt and rethrows the real error', async () => {
    let calls = 0;
    const refused = withCode('ECONNREFUSED');
    await expect(
      pingWithRetry(
        {
          ping: () => {
            calls += 1;
            return Promise.reject(refused);
          },
        },
        { attempts: 3, sleep: () => Promise.resolve() },
      ),
    ).rejects.toBe(refused);
    expect(calls).toBe(3);
  });

  it('does not retry errors that are not outages', async () => {
    let calls = 0;
    await expect(
      pingWithRetry(
        {
          ping: () => {
            calls += 1;
            return Promise.reject(withCode('28P01', 'password authentication failed'));
          },
        },
        { attempts: 5, sleep: () => Promise.resolve() },
      ),
    ).rejects.toThrow('password authentication failed');
    expect(calls).toBe(1);
  });
});
