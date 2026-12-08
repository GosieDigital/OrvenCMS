# @orven/auth

Authentication adapters for OrvenCMS. Owner: **auth-security-engineer**.

Authentication answers _who is calling_; authorization (`@orven/permissions`) answers _what they may do_.

| Adapter                                                     | Use                                                                                                                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `createOidcAuthenticator({ issuer, audience, jwksUri? })`   | Any OIDC provider (Keycloak, Auth0, Entra ID, Zitadel, …). JWKS discovered from issuer metadata if not configured. |
| `createLocalJwtAuthenticator({ secret, issuer, audience })` | HS256 tokens for local development, tests and trusted service calls.                                               |

`UserRepository` is the port used for just-in-time user provisioning; `@orven/database` implements it.
Algorithms are pinned per adapter to prevent algorithm-confusion attacks.
