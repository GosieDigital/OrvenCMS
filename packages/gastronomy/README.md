# @orven/gastronomy

The hospitality domain of OrvenCMS. Owner: **gastronomy-engineer**.

| Layer           | Contents                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| Domain entities | `Organization`, `Brand`, `Location`, `Dish` (dates as `Date`, money in minor units)                                |
| Wire contracts  | `*DtoSchema`, `create*InputSchema`, `updateDishInputSchema` – plain Zod, consumed by `@orven/api` and `@orven/sdk` |
| Ports           | `OrganizationRepository`, `BrandRepository`, `LocationRepository`, `DishRepository`                                |
| Service         | `createGastronomyService()` – use cases with server-side tenant membership + RBAC checks                           |
| Prepared models | `Menu`, `MenuCategory`, `MenuItem`, `Price`, `Availability`, `Ingredient`, `MediaReference` (schemas only)         |
| Reference data  | EU-14 allergens, dietary tags, weekly opening hours                                                                |
| Testing         | `@orven/gastronomy/testing` – in-memory repositories honouring the port contract                                   |

Rules: callers without any role in an organization receive `NotFoundError` (existence is not disclosed);
members lacking a permission receive `ForbiddenError`. Repositories must scope every query by `organizationId`
and treat an empty access list (`brandIds: []`) as "match nothing".
