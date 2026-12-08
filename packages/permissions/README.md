# @orven/permissions

Orven-owned role-based access control. Owner: **auth-security-engineer**.

- Permissions are `<resource>:<action>` strings (`dish:create`, `location:read`, …).
- Built-in roles: `owner`, `admin`, `editor`, `viewer`.
- A `RoleAssignment` grants a role at an organization, brand or location scope.
  Organization scope contains its brands and locations; brand scope contains its locations.
- `can` / `authorize` check a single resource; `resolveAccess` produces the data needed for
  server-side list filtering.

Authentication (who is the user?) lives in `@orven/auth`. This package never trusts claims
from an identity provider for authorization decisions.
