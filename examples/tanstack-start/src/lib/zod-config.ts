import { z } from 'zod';

/**
 * Zod probes for `new Function` support (its JIT) on the first parse. The probe is caught, but
 * under the Content-Security-Policy (no 'unsafe-eval', `src/lib/csp.ts`) the browser still
 * reports it as a violation. Imported first by `src/router.tsx`, before any schema runs.
 */
z.config({ jitless: true });
