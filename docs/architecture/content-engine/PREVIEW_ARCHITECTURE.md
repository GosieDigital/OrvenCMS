# Preview architecture

Preview lets an editor see the **current draft** rendered by the real frontend before publishing.
Delivery serves the **published snapshot** to everyone. Both return the same `ResolvedContent`
shape, so a frontend renders them with the same code.

| Part                                                                                   | Status                             |
| -------------------------------------------------------------------------------------- | ---------------------------------- |
| `service.entries.preview(tenant, id)` and `service.delivery.get/list`                  | _Fully implemented_                |
| Signed token helpers `signToken` / `verifySignedToken` (`packages/auth/src/tokens.ts`) | _Fully implemented_                |
| `POST …/entries/{id}/preview-token`, `GET /preview?token=`, `GET /delivery/…` routes   | _Foundation created_ (being built) |

## Preview vs delivery

|                          | Preview (`entries.preview`)                                                     | Delivery (`delivery.get`)                                                             |
| ------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Caller                   | Authenticated editor (`TenantContext`)                                          | Anyone; organization resolved from the URL                                            |
| Permission               | `content:read` at the entry's scope (else 404)                                  | none; only published data                                                             |
| Content                  | Working copy: `data`, `title`, `template`, `revision`                           | Snapshot: `publishedData`, `publishedTitle`, `publishedTemplate`, `publishedRevision` |
| Entry status             | any                                                                             | `published` only, else 404                                                            |
| Reference resolution     | `mode: 'draft'` with the editor's tenant context                                | `mode: 'published'`, no tenant                                                        |
| Dishes                   | dishes the editor may read (`dish:read`), drafts included                       | **published dishes only**                                                             |
| Locations, brands        | those the editor may read                                                       | all of the organization (public business information)                                 |
| Entries (`entry` target) | entries the editor may read                                                     | published entries only, with their published title                                    |
| Media                    | assets of the organization                                                      | assets of the organization                                                            |
| Block handling           | `migrateForDelivery` (hidden and unknown blocks removed, old versions migrated) | same                                                                                  |

Both call the internal `toResolved`, which runs `migrateForDelivery`, collects references with the
registry and resolves them per target in one batch per target. Resolvers omit ids that do not
exist, belong to another organization or are not visible in the requested mode, so the `included`
map can never contain another tenant's or unpublished data in delivery.

`ResolvedContent` contains `entry` (metadata plus `layout` hints from the template), `data`,
`included` (`{ [target]: { [id]: record } }`) and `unavailableBlocks`.

## No draft leaks

- Delivery reads only `published_data`; `unpublish` clears the snapshot.
- Published-mode resolvers filter by public visibility (the dish resolver returns only
  `status === 'published'`; the entry resolver only published entries).
- Validation at publish time does not guarantee visibility: an entry may be published while it
  references a draft dish. That dish is simply missing from `included` until it is published.
- The tests assert both: draft headings never appear in delivery and draft dishes are not included.

## Preview tokens (being built)

Frontends (for example a Next.js site) cannot use the editor's session. The intended flow:

1. The admin calls `POST /v1/organizations/{organizationId}/content/entries/{id}/preview-token`.
   The server checks `content:read` for the entry and issues a token with `signToken` from
   `@orven/auth`: HMAC-SHA256 over a base64url JSON payload, with a dedicated `purpose` label and a
   short expiry. The payload names the entry, organization and issuing user and holds no secrets.
2. The admin opens the frontend's preview URL with the token.
3. The frontend calls `GET /preview?token=…`. The server verifies the token with
   `verifySignedToken` (signature in constant time, purpose, expiry, 4 KiB size cap), then
   **re-checks that the issuing user still has access**: the user's tenant context is rebuilt and
   `entries.preview` runs as that user. A revoked membership or role makes the token useless even
   before it expires.
4. The response is the draft `ResolvedContent`. Draft responses must not be cached by shared
   caches; check the API implementation for the exact headers.

Token properties: bearer capability, short-lived, scoped to one entry and one purpose, not
revocable individually (expiry and the access re-check bound the risk). The secret must have at
least 32 bytes of entropy and comes from server configuration, never from the repository.

## Delivery lookup

`delivery.get(organizationId, { contentType, locale, slug?, brandId?, locationId? })`:

- single types ignore `slug`; collection types require it;
- the locale must be a valid locale code and must match exactly (no fallback yet, see
  [LOCALIZATION.md](LOCALIZATION.md));
- brand and location must match the entry's scope exactly (an organization-level page and a
  brand-level page with the same slug are different entries).

`delivery.list` returns published entries of a type, locale and scope (id, documentId, title,
slug, publishedAt), at most 200 per page with a cursor.
