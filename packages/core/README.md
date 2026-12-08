# @orven/core

Framework- and database-independent foundation of OrvenCMS. Owner: **core-engineer**.

| Export                                                                                                                                                | Purpose                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `OrvenError`, `ValidationError`, `NotFoundError`, `ConflictError`, `AuthenticationError`, `ForbiddenError`, `InvalidStateError`, `ConfigurationError` | Consistent error classes with stable `code`s. Transports map codes to status codes.       |
| `ResourceScope`, `scopeContains`, `organizationScope`, `brandScope`, `locationScope`                                                                  | Organization → Brand → Location tenant model.                                             |
| `createEventBus`                                                                                                                                      | Typed in-process event bus; subscriber failures are logged and reported, never swallowed. |
| `createRuntime`, `OrvenModule`                                                                                                                        | Module lifecycle: dependency-ordered start, reverse-order stop, rollback on failed start. |
| `generateId`                                                                                                                                          | Time-ordered UUIDv7 identifiers.                                                          |

Core must never import a database driver, HTTP framework or UI library.
