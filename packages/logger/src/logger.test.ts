import { describe, expect, it } from 'vitest';
import { createLogger, type LogRecord } from './index.js';

function capture(level: 'debug' | 'info' = 'info') {
  const records: LogRecord[] = [];
  const logger = createLogger({
    level,
    sink: (_line, record) => records.push(record),
    now: () => new Date('2026-01-01T00:00:00.000Z'),
  });
  return { logger, records };
}

describe('createLogger', () => {
  it('emits structured records with bound fields', () => {
    const { logger, records } = capture();
    logger.child({ requestId: 'r1' }).info('hello', { userId: 'u1' });
    expect(records).toEqual([
      {
        level: 'info',
        time: '2026-01-01T00:00:00.000Z',
        msg: 'hello',
        requestId: 'r1',
        userId: 'u1',
      },
    ]);
  });

  it('filters records below the configured level', () => {
    const { logger, records } = capture('info');
    logger.debug('hidden');
    logger.warn('shown');
    expect(records.map((record) => record.msg)).toEqual(['shown']);
    expect(logger.isLevelEnabled('debug')).toBe(false);
  });

  it('redacts sensitive keys at any depth', () => {
    const { logger, records } = capture();
    logger.info('login', { headers: { Authorization: 'Bearer abc' }, password: 'x' });
    expect(records[0]).toMatchObject({
      headers: { Authorization: '[REDACTED]' },
      password: '[REDACTED]',
    });
  });

  it('serializes errors including their cause', () => {
    const { logger, records } = capture();
    logger.error('failed', { err: new Error('outer', { cause: new Error('inner') }) });
    const err = records[0]?.err as { message: string; cause: { message: string } };
    expect(err.message).toBe('outer');
    expect(err.cause.message).toBe('inner');
  });
});
