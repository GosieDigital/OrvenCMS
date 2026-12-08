# @orven/sdk

Framework-agnostic TypeScript client for the OrvenCMS REST API. Owner: **api-engineer**.
Works in browsers, Node.js 22+, and edge runtimes. No runtime dependencies – types come from
the `@orven/gastronomy` contracts.

```ts
import { createOrvenClient, OrvenApiError } from '@orven/sdk';

const orven = createOrvenClient({
  baseUrl: 'https://cms.example.com',
  token: () => getAccessToken(),
});
const { data: dishes } = await orven.dishes.list(organizationId, { status: 'published' });
```

Errors are thrown as `OrvenApiError` with `status`, `code` and the server's RFC 9457 `problem`.
