# @orven/logger

Structured JSON logging for OrvenCMS. Owner: **core-engineer**.

- `createLogger({ level, bindings, sink, redactKeys })` – JSON-lines logger with child loggers.
- `createNoopLogger()` – silent logger for tests.
- Sensitive keys (`password`, `token`, `authorization`, …) are redacted by default.

The `Logger` interface is the stable contract; adapters to pino or OpenTelemetry can implement it later.
