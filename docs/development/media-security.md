# Media security boundary

Status: the scope model below is _Fully implemented_; private media access is _Not yet
implemented_ (recommended design at the end). Behavior is pinned by the test "serves media files
publicly by URL, whatever the asset scope" in `packages/api/src/api.test.ts`.

## Three different permissions

| Question                               | Enforced by                                                                                                                            | Rule                                                                                                                                                                                                                                        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Discover and manage** an asset       | Content service (`service.media.*`), REST `/v1/organizations/{id}/media`                                                               | `media:read` at the asset's scope to list or get it (lists use the access filter in SQL; other assets answer 404). `media:write` at the asset's scope to upload, change alt text or delete (403).                                           |
| **Reference** an asset from content    | Content service, when saving a draft (`assertReferencesExist` + media resolver in draft mode)                                          | The editor must be able to read the asset (`media:read` at its scope); otherwise the save fails with `Referenced media not found`. Delivery resolves references of published content without a user, inside the entry's organization only.  |
| **Fetch the bytes** of the stored file | `GET /media/<organization>/<asset>.<ext>` (`packages/api/src/app.ts`), or the storage's own public URL when served from a CDN / bucket | **None.** Anyone who has the URL gets the file. The URL is a capability: it contains the organization id and the asset id (UUIDv7: 48-bit timestamp plus 74 random bits), so it cannot be guessed, but it is not tied to a user or a scope. |

## Finding: URLs bypass the scope model once obtained

Verified in the test above: a brand-scoped asset is served to a request without any credentials,
while the API answers 401. Consequences:

- Anyone who saw a URL keeps access: a member whose role was revoked, a person a preview link or a
  screenshot of the network tab was shared with, browser history, proxy and CDN logs.
- Files referenced by **published** content are public by design (delivery returns their URLs).
  Files that are only in drafts, or not referenced at all, are equally reachable if their URL
  leaks.
- Responses are `cache-control: public, max-age=31536000, immutable`. Deleting an asset removes
  the file at the origin (404), but browsers and shared caches can keep serving copies.
- Brands and locations are archived, not deleted (ADR 0017), so their media is kept. If a hard
  delete is ever added, the schema's cascade would remove the media rows but not the stored files,
  which would stay reachable by URL (DB-06); that must be fixed first.
- Media served from S3-compatible storage behind a public bucket or CDN has the same model.

- Responses carry `Cross-Origin-Resource-Policy: cross-origin`, so sites and editors on other
  origins can embed the images. This adds no access beyond the public URL. It is the only header
  that differs from the rest of the API, which keeps `same-origin`. The global security headers
  are configured per path in `packages/api/src/app.ts`; they used to overwrite the handler's
  value. Pinned by "uploads media with signature checks and serves it with safe headers".

This is acceptable for website imagery, which is the intended use. It is **not** suitable for
confidential documents (contracts, supplier price lists, internal PDFs). Until private media
exists, do not upload confidential files.

## Recommended design: private media (not implemented)

Non-breaking: existing assets and URLs keep working.

1. **Visibility per asset.** New column `media_assets.visibility` (`public` | `private`, default
   `public`, so existing rows keep today's behavior). Uploads accept `visibility`; changing it
   needs `media:write` at the asset's scope.
2. **Separate key space.** Private files are stored under `private/<organization>/<asset>.<ext>`.
   `/media/*` never serves that prefix, and a private bucket or path is never published through a
   CDN. Changing visibility moves the object.
3. **Short-lived signed URLs (recommended default).** The API returns, instead of a permanent URL,
   `/media/private/<organization>/<asset>?exp=<unix>&sig=<HMAC-SHA256>` signed with a dedicated
   server secret (like `ORVEN_PREVIEW_SECRET`, but its own key). The signature covers organization,
   asset id, a per-asset `version` (bumped on delete, visibility or scope change, which revokes
   outstanding URLs) and the expiry (minutes, configurable). URLs are minted only after the
   normal `media:read` check, so the scope model decides who gets one. Responses use
   `cache-control: private, no-store`. With S3, use presigned `GET` URLs with the same short
   expiry instead of proxying the bytes.
4. **Authorized proxy (alternative).** `GET /v1/organizations/{id}/media/{asset}/file` streams the
   file after the session or bearer token is checked with `media:read` at the asset's scope.
   Strongest (every fetch is checked, revocation is immediate), but it cannot be used in `<img>`
   tags on third-party frontends without credentials and it puts all traffic through the server.
   Recommended for the admin and for downloads, with signed URLs for embedding.
5. **Delivery.** Published content referencing a private asset either fails validation at publish
   time (recommended: published content is public) or gets a signed URL per delivery response
   (then delivery responses must not be cached longer than the URL expiry).
6. **Cleanup.** Delete stored files when an asset row is deleted through cascades (brand or
   location deletion): either a deletion job that compares storage keys with rows, or delete
   assets explicitly before deleting the scope.

Tests to add with the feature: signature tampering, expiry, revocation by version bump, private
files never served by `/media/*`, scope checks before minting, and no public caching headers.
