# @orven/sdk

Framework-agnostic TypeScript client for the OrvenCMS REST API. Owner: **api-engineer**.
Works in browsers, Node.js 22+, and edge runtimes. No runtime dependencies beyond the OrvenCMS
contract packages (types and reference data from `@orven/gastronomy` and `@orven/content`).

Bearer mode (servers, scripts):

```ts
import { createOrvenClient, OrvenApiError } from '@orven/sdk';

const orven = createOrvenClient({
  baseUrl: 'https://cms.example.com',
  token: () => getAccessToken(),
});
const { data: dishes } = await orven.dishes.list(organizationId, { status: 'published' });
```

Cookie-session mode (the admin SPA, same origin):

```ts
const orven = createOrvenClient({ baseUrl: '', credentials: 'include' });
await orven.auth.login({ email, password }); // stores the CSRF token from the response
await orven.content.entries.create(organizationId, 'page', input); // sends X-Orven-CSRF
```

The CSRF token is taken from `setup.complete`, `auth.login` and `auth.session` and sent on every
unsafe request (`POST`, `PUT`, `PATCH`, `DELETE`). `withScope({ brandId, locationId })` returns a
client that adds `X-Orven-Brand` / `X-Orven-Location`.

Resources: `setup`, `auth`, `organizations`, `access`, `members`, `brands`, `locations`,
`dishes`, `content` (`schema()`, `entries.*` incl. versions, restore, preview tokens), `media`
(multipart upload), `delivery` (public API). `resolveUrl(path)` turns relative server URLs
(preview links, media) into absolute ones for the configured base URL.

Errors are thrown as `OrvenApiError` with `status`, `code` and the server's RFC 9457 `problem`
(including `issues`); `onError` observes every failed request (e.g. to detect session expiry).
