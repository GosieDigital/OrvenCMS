// Starts the built OrvenCMS server for the E2E tests against a fresh database.
//
// A uniquely named database is created on the PostgreSQL server given by
// ORVEN_E2E_ADMIN_DATABASE_URL (a role with CREATEDB), so every run starts
// uninstalled (setup wizard available). The database and the temporary media
// directory are removed when Playwright stops the server (SIGTERM).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const adminUrl = process.env.ORVEN_E2E_ADMIN_DATABASE_URL;
if (!adminUrl) throw new Error('ORVEN_E2E_ADMIN_DATABASE_URL is required');

const serverEntry = fileURLToPath(new URL('../../../apps/server/dist/main.js', import.meta.url));
const name = `orven_e2e_${randomBytes(6).toString('hex')}`;

async function admin(sql) {
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

await admin(`CREATE DATABASE "${name}"`);
const databaseUrl = new URL(adminUrl);
databaseUrl.pathname = `/${name}`;
const mediaDir = await mkdtemp(join(tmpdir(), 'orven-e2e-media-'));
console.log(`[e2e] database ${name}, media ${mediaDir}`);

// Started with `node` directly (not `pnpm start`) so a local .env cannot leak in.
const server = spawn(process.execPath, [serverEntry], {
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: databaseUrl.toString(), ORVEN_MEDIA_DIR: mediaDir },
});

let cleaning = false;
async function cleanup(code) {
  if (cleaning) return;
  cleaning = true;
  if (server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise((resolve) => server.once('exit', resolve));
  }
  try {
    await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  } catch (error) {
    console.error(`[e2e] could not drop ${name}`, error);
  }
  await rm(mediaDir, { recursive: true, force: true });
  process.exit(code);
}

server.on('exit', (code) => void cleanup(code ?? 1));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void cleanup(0));
