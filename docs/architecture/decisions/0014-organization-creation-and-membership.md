# 0014 – Organization creation, membership trust and platform grants

- Status: Accepted
- Date: 2026-12-11
- Extends: [0007](0007-authentication-and-authorization.md),
  [0010](0010-setup-and-admin-authentication.md)
- Resolves: owner decision D1 of the production readiness audit (`docs/audits/`), finding SEC-01
  and the organization-creation part of SEC-02, SEC-03 and SEC-04

## Context

The production readiness audit (SEC-01) showed a cross-tenant account takeover:

1. Any signed-in user could create an organization and became its owner.
2. As owner, they could create a local account for any email address, choosing its password.
3. They could add any identity-provider user to their organization without that user's consent.
   That user then held `member:manage` in the attacker's organization.
4. `assertMayLink` treated that role as "vouching" for the squatted local account. When the victim
   later added the same email address to their own organization, `findUserByEmail` (which preferred
   local accounts) resolved it to the attacker's account.

The attacker then signed in with the chosen password and held the victim's role. The root causes:

- Email address equality was treated as proof of identity.
- An organization role was treated as authority over accounts outside the organization.
- Creating organizations was open to every signed-in user.

ADR 0010 left open who may create organizations in self-hosted mode.

## Decision

### Trust model

- **Email address equality alone never establishes membership.** Matching an address is not proof
  that the person who controls it agrees, and a local account's address is not verified.
- **An organization role never implies platform authority.** `owner` or `admin` of one organization
  has no authority over accounts or organizations outside it.
- **An account joins an organization only through:**
  1. an invitation that the invited person accepts after proving control of the address (contract
     below, _Not yet implemented_); or
  2. trusted provisioning by an actor holding an explicit platform grant, addressed by account ID
     (`userId`), never by email; or
  3. the operator CLI, which has direct database access and is already fully trusted (ADR 0010).

  A new local account created in an organization (self-hosted) is the one exception. It has no
  other membership, so nothing is taken over: the account and its first role are created in one
  transaction. An address that already belongs to any account is refused with 409 and never linked.

### Platform permissions

Two platform permissions live outside the organization role model:

| Permission                      | Allows                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------ |
| `platform:create-organization`  | `POST /v1/organizations` (creating additional organizations)                   |
| `platform:provision-membership` | Granting a role to an account that is not yet a member, by `userId` (no email) |

- They are stored per user in `platform_grants` (migration `0005`), with `granted_by`, `source`
  (`setup`, `migration`, `cli`, `seed`) and `granted_at`, so every grant is attributable.
- **No organization role implies them**, and no organization role can grant them. They are loaded
  into every authenticated actor (bearer token or session) and exposed on
  `TenantContext.platformPermissions`.
- Sources:
  - **Self-hosted setup** grants both to the setup administrator, in the setup transaction. The
    initial organization comes from setup.
  - **Migration 0005** backfills both for the installation's `completed_by` user, so upgraded
    installations keep working.
  - **The operator CLI** grants and revokes them explicitly (`admin platform-grant`,
    `admin platform-revoke`, `admin status` lists them).
  - **The development seed** grants them to the development user (development only).
- In **cloud mode** nobody holds them by default. `POST /v1/organizations` is therefore closed until
  the provisioning control plane (the `CloudProvisioningContract`, _Prepared_) grants them to its
  service identity. That is the narrowly scoped system permission developer and API workflows use;
  they never borrow an organization role for it.

### Adding members (`POST /v1/organizations/{id}/members`)

The request names **either** `email` **or** `userId`:

| Target                                                        | Result                                                                |
| ------------------------------------------------------------- | --------------------------------------------------------------------- |
| `userId` or `email` of an existing member                     | Another role or scope for that member (normal `member:manage` checks) |
| `userId` of a non-member, caller holds `provision-membership` | Provisioned; logged as `membership provisioned`                       |
| `email` + `displayName` + `password` (self-hosted)            | New local account and first role, atomically                          |
| Anything else (unknown, non-member, forged or foreign IDs)    | Uniform `404 Member` with the same hint                               |

- Email lookups only consider accounts that are already members of the organization, so the
  response does not reveal whether an account exists elsewhere.
- Several members sharing one address cannot be told apart; the API asks for `userId` (409).
- Only organization-wide member managers (owners and admins) can create local accounts.
- The existing checks still apply: `member:manage` at the scope, no privilege escalation, owners
  are organization-wide, the last owner cannot be removed.
- Concurrency: the unique constraint on role assignments settles concurrent grants, and account
  creation plus its first role is one transaction.

### Operator CLI

- `admin grant-owner --organization <id> --user-id <id>` for an existing account, or
  `--email <address> [--name <name>]` to create a **new** local account. If the address is already
  used, the command refuses and lists the matching accounts (issuer, memberships) so the operator
  chooses by ID. There is no email-based linking.
- `admin find-users --email <address>` lists all accounts with an address.
- `admin platform-grant|platform-revoke --user-id <id> --permission <permission>`.

### Identity providers

- An OIDC `email` claim is only used when `email_verified` is `true`; otherwise the user has no
  email in OrvenCMS (unchanged since ADR 0007).
- Even a verified email is never used to link or merge accounts. A local account and an OIDC user
  with the same address stay separate accounts.

### Future invitation contract (_Not yet implemented_)

Invitations replace operator provisioning for everyday onboarding. They must meet this contract:

- **Token**: at least 256 bits from a CSPRNG, shown once, stored only as a hash (SHA-256 or
  stronger). Constant-time comparison.
- **Binding**: one invitation names one organization, one role and scope, one email address and the
  inviting user. Creating it requires the same checks as `members.add` (no escalation).
- **Single use and expiry**: an expiry (default 7 days, configurable, bounded); accepted, revoked
  and expired invitations cannot be used again. Inviting users and owners can revoke.
- **Proof of email control**: the token is delivered to the address. Accepting proves control of
  the mailbox at that moment, not ownership of an existing account.
- **Existing accounts authenticate**: if the accepting person already has an account, they sign in
  to it first. The invitation is then bound to that signed-in account, regardless of the account's
  own email. Accepting never signs anyone in and never sets a password of an existing account.
- **New accounts**: a new local account can be created during acceptance, with the verified address
  marked as verified.
- **No account-existence oracle**: creating an invitation returns the same response whether or not
  an account with that address exists. The accept page does not reveal it either.
- **Atomic and replay-safe acceptance**: one transaction marks the invitation accepted (conditional
  update on `status = 'pending' AND expires_at > now()`) and creates the role assignment. Concurrent
  or repeated acceptances get one success and otherwise a uniform "invalid or expired invitation".
- **Audit**: creation, revocation, acceptance and expiry are recorded with actor and target.
- **Rate limits** on creation and acceptance.

## Consequences

- The SEC-01 chain fails at each step that depended on implicit trust: creating an organization
  needs a platform grant, a squatted address cannot be linked, and adding an identity-provider user
  without consent needs a platform grant and the user's ID.
- Organization owners can no longer add an existing account of another organization by email. Until
  invitations exist, they ask the operator, who provisions by `userId` (CLI or an account with
  `platform:provision-membership`). This is a deliberate usability cost.
- Self-hosted installations upgraded from earlier versions keep organization creation for the setup
  administrator through the migration backfill. Other users who created organizations before need a
  grant.
- A residual oracle remains: creating a new local account for an address that already exists
  returns 409. Only organization-wide member managers reach this path, and the invitation flow will
  remove it.
- `upsertFromIdentity` keeps the previous email when an identity provider stops sending a verified
  one (SEC-07, separate finding). This does not affect linking, which no longer uses email.

## Alternatives considered

- **Keep vouching but restrict it to one organization**: still links by email, and the boundary
  between "vouched" and "not vouched" is subtle. Rejected.
- **Use `organization:create` as an organization permission**: an organization role would then
  grant platform-level authority, which is exactly the confusion this ADR removes. Rejected.
- **Build invitations now**: the full flow needs email delivery, token storage, an accept UI and
  audit. Removing implicit linking and requiring explicit grants closes SEC-01 without it, so the
  invitation flow is deferred (roadmap WP-2.1) under the contract above.
- **Email verification for local accounts**: does not stop the attack on its own (the attacker can
  verify an address they control and the victim may not exist yet), and needs email delivery.
  Deferred to the invitation work.
