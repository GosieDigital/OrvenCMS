# OrvenCMS × SvelteKit (prepared)

**Status: prepared for future implementation.** This directory is a placeholder for an example built with SvelteKit
that renders an OrvenCMS menu. It is intentionally not a workspace package yet, so it does
not add framework dependencies to the monorepo install.

The example will use the typed SDK, which already works in any runtime with `fetch`:

```ts
import { createOrvenClient } from '@orven/sdk';

const orven = createOrvenClient({
  baseUrl: process.env.ORVEN_API_URL ?? 'http://localhost:3000',
  token: process.env.ORVEN_TOKEN,
});

const { data: dishes } = await orven.dishes.list(organizationId, { status: 'published' });
```

Planned scope: list published dishes with allergens and prices, and location pages with opening
hours. This waits on a public read API (delivery tokens) — see `docs/roadmap.md`. Today every API
call needs a user access token, which must not be shipped to browsers.
