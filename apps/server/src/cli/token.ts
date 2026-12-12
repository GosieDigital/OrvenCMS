/**
 * Mints a local development token (ORVEN_AUTH_MODE=local only).
 *   pnpm --filter @orven/server token --sub alice --name "Alice" --expires 8h
 * Tokens live at most 7 days; the server also refuses older ones (SEC-11).
 */
import { parseArgs } from 'node:util';
import { signLocalToken } from '@orven/auth';
import { loadConfig } from '../config.js';

const config = loadConfig(process.env);
if (config.auth.mode !== 'local') {
  process.stderr.write(
    'Tokens can only be minted with ORVEN_AUTH_MODE=local. Use your identity provider instead.\n',
  );
  process.exit(1);
}
const { values } = parseArgs({
  // pnpm forwards a literal "--" separator; drop it.
  args: process.argv.slice(2).filter((argument) => argument !== '--'),
  options: {
    sub: { type: 'string', default: 'dev' },
    name: { type: 'string' },
    email: { type: 'string' },
    expires: { type: 'string', default: '8h' },
  },
});
let token: string;
try {
  token = await signLocalToken({
    ...config.auth,
    subject: values.sub,
    expiresIn: values.expires,
    ...(values.name === undefined ? {} : { name: values.name }),
    ...(values.email === undefined ? {} : { email: values.email }),
  });
} catch (error) {
  // For example --expires over the 7-day cap (SEC-11).
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
process.stdout.write(`${token}\n`);
