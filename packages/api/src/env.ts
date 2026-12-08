import type { Logger } from '@orven/logger';
import type { Actor } from '@orven/gastronomy';

/** Hono context variables set by the API middleware. */
export interface ApiEnv {
  Variables: {
    requestId: string;
    logger: Logger;
    /** Set by the authentication middleware on every /v1 route. */
    actor: Actor;
  };
}
