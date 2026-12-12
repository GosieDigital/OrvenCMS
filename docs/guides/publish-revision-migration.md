# Migration: name the revision when you publish (D12)

Publishing without naming the revision you reviewed is **deprecated** and will be **refused** in a
later release. This page is the target of the `Link: <…>; rel="deprecation"` header that the API
sends on such requests (RFC 9745).

## Why

A publish that does not name a revision publishes whatever the draft holds at that moment. If
someone saved a newer edit after you reviewed the draft, that unreviewed edit would go live. Naming
the revision makes the server refuse the publish instead, so you can reload and review again.

## What changes

| Request                                                       | Today (stage 1)                                     | After stage 2                         |
| ------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------- |
| `POST …/content/entries/{entryId}/publish` without `revision` | Publishes; `Deprecation` and `Link` headers are set | `400 Bad Request` (problem+json)      |
| `POST …/content/entries/{entryId}/publish` with a stale one   | `409 Conflict`                                      | `409 Conflict` (unchanged)            |
| `POST …/dishes/{dishId}/publish` without `If-Match`           | Publishes; `Deprecation` and `Link` headers are set | `428 Precondition Required`           |
| `POST …/dishes/{dishId}/publish` with a stale `If-Match`      | `412 Precondition Failed`                           | `412 Precondition Failed` (unchanged) |
| Any publish that names the current revision                   | Publishes, no deprecation headers                   | Publishes (unchanged)                 |

The deprecation date in the `Deprecation` header is `@1797033600` (2026-12-12). Stage 2 has no
date yet. The current proposal is a later release, at least 30 days after the release that contains
stage 1. The CHANGELOG will announce it.

## How to migrate

**Content entries:** send the `revision` of the entry you reviewed in the request body.

```http
POST /v1/organizations/{organizationId}/content/entries/{entryId}/publish
Content-Type: application/json

{ "revision": 7 }
```

The `revision` comes from the entry you loaded (`GET …/content/entries/{entryId}`) or from the response
of your last save.

**Dishes:** send the dish's revision as an entity tag in `If-Match`.

```http
POST /v1/organizations/{organizationId}/dishes/{dishId}/publish
If-Match: "7"
```

The value is the `ETag` header of `GET …/dishes/{dishId}` or of your last save, or the dish's
`revision` in quotes.

**SDK (`@orven/sdk`):** `dishes.publish(organizationId, dishId, { revision })` and
`content.entries.publish(organizationId, entryId, { revision })` already require the revision, so
code that type-checks against the current SDK is migrated.

**Admin:** the bundled admin already sends the revision. No action is needed.

## How to check

- **Responses:** a response that carries `Deprecation` comes from a request that should be migrated.
  Error responses to such a request carry it too. Browsers on another origin cannot read these
  headers today, because the API's CORS configuration does not expose them. Check them server-side,
  from the same origin, or in the browser's network panel.
- **Server log:** after a publish without a revision **succeeds**, the server logs one warning per
  organization and kind: `publish without a revision is deprecated (D12)`, with `kind` and
  `organizationId`. A refused, invalid or failed publish logs nothing. The record of warned
  organizations is per process: it resets when the process restarts, and also after 10,000
  organizations, so the same organization can be logged again later.

## Handling the conflict

When the revision is stale (`409` for content, `412` for dishes), someone changed the draft after
you loaded it. Reload, review the change, and publish again with the new revision. Do not retry
blindly with the latest revision: that publishes the edit you have not reviewed.

See also: [Dynamic content](dynamic-content.md#publish-unpublish-versions).
