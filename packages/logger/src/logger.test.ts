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

  describe('redaction (OPS-09)', () => {
    it('redacts secret-like keys by pattern, case-insensitively', () => {
      const { logger, records } = capture();
      const fields = {
        csrfToken: 'a',
        sessionToken: 'b',
        tokenHash: 'c',
        setupToken: 'd',
        previewToken: 'e',
        'set-cookie': 'f',
        connectionString: 'g',
        databaseUrl: 'h',
        DATABASE_URL: 'i',
        passwordHash: 'j',
        'x-api-key': 'k',
        privateKey: 'l',
        clientSecret: 'm',
        credentials: { user: 'n' },
        dsn: 'o',
        sessionId: 'p',
        session: { id: 'q' },
      };
      logger.info('fields', fields);
      const record = records[0] as Record<string, unknown>;
      for (const key of Object.keys(fields)) expect(record[key], key).toBe('[REDACTED]');
    });

    it('keeps useful operational fields readable', () => {
      const { logger, records } = capture();
      logger.info('request', {
        requestId: 'r1',
        method: 'POST',
        path: '/v1/organizations/o1/content',
        status: 201,
        durationMs: 12,
        organizationId: 'o1',
        userId: 'u1',
        code: 'conflict',
      });
      expect(records[0]).toMatchObject({
        requestId: 'r1',
        method: 'POST',
        path: '/v1/organizations/o1/content',
        status: 201,
        durationMs: 12,
        organizationId: 'o1',
        userId: 'u1',
        code: 'conflict',
      });
    });

    it('redacts inside error causes, at every level', () => {
      const { logger, records } = capture();
      const inner = Object.assign(new Error('inner'), { code: 'E1' });
      const middle = new Error('middle', { cause: { password: 'p1', detail: { token: 't1' } } });
      const outer = new Error('outer', {
        cause: new Error('wrapper', { cause: { inner, apiKey: 'k1', ok: 'visible' } }),
      });
      logger.error('failed', { err: outer, other: middle });
      const line = JSON.stringify(records[0]);
      for (const secret of ['p1', 't1', 'k1']) expect(line).not.toContain(`"${secret}"`);
      const err = records[0]?.err as {
        cause: { message: string; cause: { apiKey: string; ok: string; inner: { code: string } } };
      };
      expect(err.cause.message).toBe('wrapper');
      expect(err.cause.cause.apiKey).toBe('[REDACTED]');
      expect(err.cause.cause.ok).toBe('visible');
      expect(err.cause.cause.inner.code).toBe('E1');
      const other = records[0]?.other as { cause: { password: string; detail: { token: string } } };
      expect(other.cause).toEqual({ password: '[REDACTED]', detail: { token: '[REDACTED]' } });
    });

    it('applies custom redactKeys to error causes too', () => {
      const records: LogRecord[] = [];
      const logger = createLogger({
        redactKeys: ['iban'],
        sink: (_line, record) => records.push(record),
      });
      logger.error('failed', { err: new Error('outer', { cause: { iban: 'DE00' } }) });
      expect(JSON.stringify(records[0])).not.toContain('DE00');
    });

    it('custom redactKeys extend the defaults instead of replacing them', () => {
      const records: LogRecord[] = [];
      const logger = createLogger({
        redactKeys: ['Iban'],
        sink: (_line, record) => records.push(record),
      });
      logger.info('payment', { iban: 'DE00', password: 'p', authorization: 'Bearer x', name: 'n' });
      expect(records[0]).toMatchObject({
        iban: '[REDACTED]',
        password: '[REDACTED]',
        authorization: '[REDACTED]',
        name: 'n',
      });
    });

    it('masks passwords in URLs in values, messages and error text', () => {
      const { logger, records } = capture();
      const url = 'postgres://orven:s3cr3t@db.internal:5432/orven';
      logger.error(`cannot reach ${url}`, {
        target: url,
        nested: [{ endpoint: 'https://user:pw@example.com/path' }],
        err: new Error(`connect failed for ${url}`),
        plain: 'https://example.com/a@b',
      });
      const line = JSON.stringify(records[0]);
      expect(line).not.toContain('s3cr3t');
      expect(line).not.toContain(':pw@');
      expect(records[0]?.msg).toBe('cannot reach postgres://***@db.internal:5432/orven');
      expect(records[0]?.target).toBe('postgres://***@db.internal:5432/orven');
      expect(line).toContain('https://***@example.com/path');
      expect(records[0]?.plain).toBe('https://example.com/a@b');
    });

    it('masks the whole password when it contains an unencoded @', () => {
      const { logger, records } = capture();
      logger.info('db', { url: 'postgres://u:p@ss@db.internal/orven' });
      expect(records[0]?.url).toBe('postgres://***@db.internal/orven');
    });

    it('masks in linear time on hostile input (no ReDoS through the request path)', () => {
      const { logger } = capture();
      const hostile = [
        `/v1/${'a.'.repeat(50_000)}`,
        `${'a'.repeat(50_000)}://`,
        `x://${'a'.repeat(100_000)}`,
        `x://a:${'b'.repeat(100_000)}`,
        'x://a:b'.repeat(15_000),
      ];
      for (const value of hostile) {
        const started = performance.now();
        logger.info('request', { path: value, msgText: value });
        // The quadratic pattern took seconds for these inputs; linear takes a few ms.
        expect(performance.now() - started, value.slice(0, 20)).toBeLessThan(250);
      }
    });

    it('handles circular structures and self-referencing causes', () => {
      const { logger, records } = capture();
      const loop: Record<string, unknown> = { name: 'loop' };
      loop.self = loop;
      const error = new Error('self');
      (error as { cause?: unknown }).cause = error;
      logger.error('cycles', { loop, err: error });
      expect(records[0]).toMatchObject({
        loop: { name: 'loop', self: '[Circular]' },
        err: { message: 'self', cause: '[Circular]' },
      });
    });
  });
});
