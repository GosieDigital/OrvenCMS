# @orven/content

Generic content modelling. Owner: **content-engineer**.

Implemented in 0.0.1:

- Field types: `text`, `longText`, `number`, `boolean`, `date`, `select`, `reference`, `media`.
- `defineContentType` validates content type definitions (stored as data, not code).
- `compileEntrySchema` / `validateEntry` build Zod validators for entries, including localized fields.
- Publication workflow (`draft` → `published` → `archived`) with `transitionPublication`.
- Locale codes and `resolveLocalized` fallback resolution.

Not yet implemented: persistence and REST endpoints for generic entries, versioning, relations
resolution, full localization configuration (see `docs/roadmap.md`).
