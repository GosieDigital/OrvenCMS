import { createServerEntry } from '@tanstack/react-start/server-entry';
import { createStartHandler, defaultStreamHandler } from '@tanstack/react-start/server';
import { getShowcaseConfig } from './server/config.server';

/**
 * Server entry. It is TanStack Start's default entry plus one rule: the configuration is
 * validated when the server loads, not on the first request that happens to need it.
 *
 * An invalid configuration (for example no `ORVEN_SHOWCASE_MODE` in production) throws here, so
 * the server fails to start. The mode is fixed for the life of the process; the per-request
 * code reads the same cached value.
 */
getShowcaseConfig();

const fetch = createStartHandler(defaultStreamHandler);

export default createServerEntry({ fetch });
