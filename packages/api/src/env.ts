import type { AuthenticatedSession } from '@orven/accounts';
import type { Actor } from '@orven/gastronomy';
import type { Logger } from '@orven/logger';
import type { AuthContext, TenantContext } from '@orven/permissions';

/** Hono context variables set by the API middleware. */
export interface ApiEnv {
  Variables: {
    requestId: string;
    logger: Logger;
    /** Set by the authentication middleware on every protected /v1 route. */
    actor: Actor;
    /** How the caller authenticated (session cookie, bearer token, cloud IdP). */
    auth: AuthContext;
    /** Present for cookie sessions (self-hosted password login). */
    session: AuthenticatedSession | undefined;
    /**
     * Verified tenant context, set by the tenant middleware on every
     * `/v1/organizations/{organizationId}/...` route. Never built from
     * client input without checking membership.
     */
    tenant: TenantContext | undefined;
  };
}
