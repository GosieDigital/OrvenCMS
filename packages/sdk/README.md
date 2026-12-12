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
await orven.content.entries.create(organizationId, {
  contentType: 'page',
  locale: 'en',
  title: 'About us',
  slug: 'about-us',
}); // sends X-Orven-CSRF
```

Handling conflicts by their stable `reason` (never by the message text):

```ts
try {
  await orven.content.entries.update(organizationId, entryId, { revision, title });
} catch (error) {
  if (error instanceof OrvenApiError && error.code === 'conflict') {
    if (error.reason === 'stale_revision') {
      // error.problem?.details?.currentRevision: reload and merge
    } else if (error.reason === 'slug_taken' || error.reason === 'published_slug_taken') {
      // error.problem?.details?.field === 'slug'
    }
  }
  throw error;
}
```

These examples are type-checked in `src/readme-examples.test.ts`.

The CSRF token is taken from `setup.complete`, `auth.login` and `auth.session` and sent on every
unsafe request (`POST`, `PUT`, `PATCH`, `DELETE`). `withScope({ brandId, locationId })` returns a
client that adds `X-Orven-Brand` / `X-Orven-Location`.

Resources: `setup`, `auth`, `organizations`, `access`, `members`, `brands`, `locations`,
`dishes`, `content` (`schema()`, `entries.*` incl. versions, restore, preview tokens), `media`
(multipart upload), `delivery` (public API). `resolveUrl(path)` turns relative server URLs
(preview links, media) into absolute ones for the configured base URL.

Errors are thrown as `OrvenApiError` with `status`, `code`, `reason` and the server's RFC 9457
`problem` (including `issues` and public `details`); `onError` observes every failed request
(e.g. to detect session expiry). Documented 409 reasons (`ConflictReason`): `slug_taken`,
`published_slug_taken`, `stale_revision`, `locale_exists`, `single_entry_exists`,
`media_in_use`, `already_exists`, `reference_conflict`. Conflicts without a documented reason
omit `reason`.
