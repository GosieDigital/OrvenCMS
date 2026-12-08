# @orven/testing (private)

Shared test utilities. Owner: **qa-engineer**.

- `TEST_AUTH`, `createTestAuthenticator()`, `signTestToken(subject)` – local JWTs for tests.
- `fixtures` – realistic hospitality sample inputs.
- `describeStorageConformance(name, factory)` – contract suite every storage adapter must pass.

Database test infrastructure lives in `@orven/database/testing` (`createTestDatabase`) to keep
database specifics in the database package. In-memory repositories live in `@orven/gastronomy/testing`.
