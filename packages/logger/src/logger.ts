/**
 * Minimal structured logger. Emits one JSON object per line, supports child
 * loggers with bound fields and redacts sensitive keys by default.
 *
 * The `Logger` interface is the contract every OrvenCMS package depends on;
 * deployments can adapt it to pino, OpenTelemetry, etc. without touching callers.
 */

export const LOG_LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type LogFields = Record<string, unknown>;

export interface Logger {
  trace(message: string, fields?: LogFields): void;
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  fatal(message: string, fields?: LogFields): void;
  child(bindings: LogFields): Logger;
  isLevelEnabled(level: LogLevel): boolean;
}

export interface LogRecord extends LogFields {
  level: LogLevel;
  time: string;
  msg: string;
}

export type LogSink = (line: string, record: LogRecord) => void;

export interface CreateLoggerOptions {
  level?: LogLevel;
  /** Fields bound to every record (e.g. service name). */
  bindings?: LogFields;
  /** Destination for serialized records. Defaults to stdout. */
  sink?: LogSink;
  /** Keys whose values are replaced by "[REDACTED]" at any depth. */
  redactKeys?: readonly string[];
  /** Clock override for deterministic tests. */
  now?: () => Date;
}

const DEFAULT_REDACT_KEYS = [
  'password',
  'secret',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'cookie',
  'apiKey',
  'secretAccessKey',
];

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
};

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && (LOG_LEVELS as readonly string[]).includes(value);
}

const defaultSink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

function serializeError(error: Error, seen: WeakSet<object>): Record<string, unknown> {
  const serialized: Record<string, unknown> = {
    name: error.name,
    message: error.message,
    stack: error.stack,
  };
  const withCode = error as Error & { code?: unknown };
  if (withCode.code !== undefined) serialized.code = withCode.code;
  if (error.cause !== undefined) serialized.cause = normalize(error.cause, seen, new Set());
  return serialized;
}

function normalize(value: unknown, seen: WeakSet<object>, redact: ReadonlySet<string>): unknown {
  if (value instanceof Error) return serializeError(value, seen);
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => normalize(item, seen, redact));
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    output[key] = redact.has(key.toLowerCase()) ? '[REDACTED]' : normalize(entry, seen, redact);
  }
  return output;
}

export function createLogger(options: CreateLoggerOptions = {}): Logger {
  const level = options.level ?? 'info';
  const sink = options.sink ?? defaultSink;
  const now = options.now ?? (() => new Date());
  const redact = new Set(
    (options.redactKeys ?? DEFAULT_REDACT_KEYS).map((key) => key.toLowerCase()),
  );
  const threshold = LEVEL_WEIGHT[level];

  const build = (bindings: LogFields): Logger => {
    const emit = (recordLevel: LogLevel, message: string, fields?: LogFields): void => {
      if (LEVEL_WEIGHT[recordLevel] < threshold) return;
      const merged = normalize({ ...bindings, ...fields }, new WeakSet(), redact) as LogFields;
      const record: LogRecord = {
        level: recordLevel,
        time: now().toISOString(),
        msg: message,
        ...merged,
      };
      sink(JSON.stringify(record), record);
    };

    return {
      trace: (message, fields) => {
        emit('trace', message, fields);
      },
      debug: (message, fields) => {
        emit('debug', message, fields);
      },
      info: (message, fields) => {
        emit('info', message, fields);
      },
      warn: (message, fields) => {
        emit('warn', message, fields);
      },
      error: (message, fields) => {
        emit('error', message, fields);
      },
      fatal: (message, fields) => {
        emit('fatal', message, fields);
      },
      child: (childBindings) => build({ ...bindings, ...childBindings }),
      isLevelEnabled: (candidate) => LEVEL_WEIGHT[candidate] >= threshold,
    };
  };

  return build(options.bindings ?? {});
}

/** A logger that discards everything; useful for tests and library defaults. */
export function createNoopLogger(): Logger {
  const noop = (): void => undefined;
  const logger: Logger = {
    trace: noop,
    debug: noop,
    info: noop,
    warn: noop,
    error: noop,
    fatal: noop,
    child: () => logger,
    isLevelEnabled: () => false,
  };
  return logger;
}
