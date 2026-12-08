/**
 * Mints a local development token (ORVEN_AUTH_MODE=local only).
 *   pnpm --filter @orven/server token --sub alice --name "Alice" --expires 8h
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
const token = await signLocalToken({
  ...config.auth,
  subject: values.sub,
  expiresIn: values.expires,
  ...(values.name === undefined ? {} : { name: values.name }),
  ...(values.email === undefined ? {} : { email: values.email }),
});
process.stdout.write(`${token}\n`);
