# @orven/docs

Generates the API reference from the code: `pnpm --filter @orven/docs build` writes
`dist/openapi.json` (OpenAPI 3.1, derived from the Zod contracts in `@orven/api`) and a static
`dist/index.html`. Owner: **api-engineer**. Narrative documentation lives in the repository's `docs/` folder.
