#!/usr/bin/env node
// Runtime smoke test of the production image with the self-hosted compose
// template (OPS-02, P3-03b). It verifies the built image itself: unit,
// integration and E2E tests do not exercise the Dockerfile's `pnpm deploy`
// output, the hardened compose settings or the start order.
//
// Usage (from the repository root, after building the image):
//
//   ORVEN_SMOKE_IMAGE=orven-server:ci node infrastructure/docker/smoke-test.mjs
//
// Environment:
//   ORVEN_SMOKE_IMAGE           required: local tag of the image under test
//   ORVEN_SMOKE_POSTGRES_IMAGE  optional: PostgreSQL image reference (same digest
//                               as the compose template, e.g. from a mirror)
//   ORVEN_SMOKE_PORT            optional: loopback port (default 3300)
//   ORVEN_SMOKE_KEEP=1          optional: keep the stack and print its location
//
// Secrets are generated per run, written to a 0600 file in a temporary
// directory and never printed. Logs shown on failure have them masked.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const composeFile = join(root, 'templates/self-hosted/docker-compose.yml');
const image = process.env.ORVEN_SMOKE_IMAGE;
if (!image) {
  console.error('ORVEN_SMOKE_IMAGE is required (the local tag of the image to test)');
  process.exit(2);
}
const port = Number(process.env.ORVEN_SMOKE_PORT ?? '3300');
const base = `http://127.0.0.1:${String(port)}`;
const project = `orven-smoke-${randomBytes(3).toString('hex')}`;
const keep = process.env.ORVEN_SMOKE_KEEP === '1';

const secrets = {
  POSTGRES_PASSWORD: randomBytes(24).toString('hex'),
  ORVEN_PREVIEW_SECRET: randomBytes(32).toString('hex'),
  ORVEN_SETUP_TOKEN: randomBytes(16).toString('hex'),
};
const adminPassword = `Smoke-${randomBytes(12).toString('hex')}`;
const masked = [...Object.values(secrets), adminPassword];
const mask = (text) => masked.reduce((out, secret) => out.split(secret).join('***'), text);

const dir = mkdtempSync(join(process.env.RUNNER_TEMP ?? tmpdir(), 'orven-smoke-'));
const envFile = join(dir, 'orven.env');
const overrideFile = join(dir, 'compose.override.yml');
writeFileSync(
  envFile,
  [
    ...Object.entries(secrets).map(([key, value]) => `${key}=${value}`),
    `ORVEN_PUBLIC_URL=https://cms.smoke.invalid`,
    'ORVEN_TRUST_PROXY=false',
    `ORVEN_IMAGE=${image}`,
    'ORVEN_PUBLISH_ADDRESS=127.0.0.1',
    `ORVEN_PUBLISH_PORT=${String(port)}`,
    '',
  ].join('\n'),
  { mode: 0o600 },
);
const postgresImage = process.env.ORVEN_SMOKE_POSTGRES_IMAGE;
writeFileSync(
  overrideFile,
  [
    'services:',
    ...(postgresImage ? ['  postgres:', `    image: ${JSON.stringify(postgresImage)}`] : []),
    '  migrate:',
    '    pull_policy: never',
    '  orven:',
    '    pull_policy: never',
    '    env_file: !override',
    `      - path: ${JSON.stringify(envFile)}`,
    '        required: true',
    '',
  ].join('\n'),
);

const composeArgs = ['compose', '-p', project, '--env-file', envFile];
composeArgs.push('-f', composeFile, '-f', overrideFile);
function compose(...args) {
  return execFileSync('docker', [...composeArgs, ...args], { encoding: 'utf8' });
}
function composeStatus(...args) {
  const result = spawnSync('docker', [...composeArgs, ...args], { encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}
function docker(...args) {
  return execFileSync('docker', args, { encoding: 'utf8' }).trim();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function http(path, init = {}) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
  const body = Buffer.from(await response.arrayBuffer());
  return { status: response.status, headers: response.headers, body };
}
async function waitFor(description, predicate, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = 'no attempt';
  while (Date.now() < deadline) {
    try {
      const result = await predicate();
      if (result === true) return;
      last = String(result);
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await sleep(1000);
  }
  throw new Error(`timed out after ${String(timeoutMs)} ms waiting for ${description} (${last})`);
}
const statusOf = async (path) => (await http(path)).status;

let failed = false;
const results = [];
async function step(name, fn) {
  if (failed) return;
  try {
    await fn();
    results.push(`ok   ${name}`);
    console.log(`ok   ${name}`);
  } catch (error) {
    failed = true;
    const message = error instanceof Error ? error.message : String(error);
    results.push(`FAIL ${name}: ${mask(message)}`);
    console.error(`FAIL ${name}: ${mask(message)}`);
  }
}
function expect(condition, message) {
  if (!condition) throw new Error(message);
}

// A 1x1 PNG, enough for the media pipeline's content sniffing.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const session = { cookie: '', csrf: '' };
const admin = { email: 'smoke-admin@example.com' };
let organizationId = '';
let mediaPath = '';

try {
  console.log(`Smoke test of ${image} (compose project ${project}, ${base})`);

  await step('image: package managers absent (OPS-07)', () => {
    const probe = spawnSync(
      'docker',
      [
        'run',
        '--rm',
        '--entrypoint',
        'sh',
        image,
        '-c',
        'command -v npm || command -v npx || command -v corepack || command -v yarn',
      ],
      { encoding: 'utf8' },
    );
    expect(probe.status !== 0, `found ${probe.stdout.trim()}`);
  });

  await step('image: runs as the unprivileged node user', () => {
    const user = docker('image', 'inspect', '--format', '{{.Config.User}}', image);
    expect(user === 'node', `Config.User is "${user}"`);
  });

  await step('compose: configuration renders', () => {
    compose('config', '--quiet');
  });

  await step('compose: up --wait (postgres healthy, migrate exits 0, server ready)', () => {
    const up = composeStatus('up', '--detach', '--no-build', '--wait', '--wait-timeout', '180');
    expect(up.status === 0, `compose up failed: ${up.output.slice(-2000)}`);
    const exitCode = docker('inspect', '--format', '{{.State.ExitCode}}', `${project}-migrate-1`);
    expect(exitCode === '0', `migrate exited with ${exitCode}`);
  });

  await step('compose: hardening applied to the server container', () => {
    const container = `${project}-orven-1`;
    const inspect = JSON.parse(docker('inspect', container))[0];
    expect(inspect.HostConfig.ReadonlyRootfs === true, 'root filesystem is writable');
    expect(
      JSON.stringify(inspect.HostConfig.CapDrop ?? []).includes('ALL'),
      'capabilities not dropped',
    );
    expect(
      (inspect.HostConfig.SecurityOpt ?? []).some((o) => o.startsWith('no-new-privileges')),
      'no-new-privileges missing',
    );
    expect(inspect.Config.User === 'node', `runs as "${String(inspect.Config.User)}"`);
  });

  await step('migrate: second run is a no-op', () => {
    const run = composeStatus('run', '--rm', '--no-deps', 'migrate');
    expect(run.status === 0, `exit ${String(run.status)}: ${run.output.slice(-1000)}`);
    expect(/up to date/i.test(run.output), 'did not report "up to date"');
  });

  await step('http: liveness, readiness, admin UI and security headers', async () => {
    expect((await statusOf('/health')) === 200, '/health not 200');
    expect((await statusOf('/health/ready')) === 200, '/health/ready not 200');
    const adminUi = await http('/admin/');
    expect(adminUi.status === 200, `/admin/ answered ${String(adminUi.status)}`);
    expect(
      (adminUi.headers.get('content-security-policy') ?? '').includes("default-src 'self'"),
      'admin UI without a strict CSP',
    );
    const api = await http('/v1/setup/status');
    expect(api.status === 200, `/v1/setup/status answered ${String(api.status)}`);
    expect(api.headers.get('x-content-type-options') === 'nosniff', 'nosniff missing');
    expect(api.headers.has('strict-transport-security'), 'HSTS missing');
  });

  await step('setup: requires the setup token, succeeds once (201), then 409', async () => {
    const body = {
      admin: { name: 'Smoke Admin', email: admin.email, password: adminPassword },
      organization: { name: 'Smoke Organization' },
      brand: { name: 'Smoke Brand' },
      location: {
        name: 'Smoke Location',
        address: { line1: 'Teststraße 1', postalCode: '10115', city: 'Berlin', countryCode: 'DE' },
      },
      defaultLocale: 'de',
      timeZone: 'Europe/Berlin',
    };
    const post = (payload) =>
      http('/v1/setup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
    const withoutToken = await post(body);
    expect(withoutToken.status === 401, `without token: ${String(withoutToken.status)}`);
    const first = await post({ ...body, setupToken: secrets.ORVEN_SETUP_TOKEN });
    expect(first.status === 201, `first setup: ${String(first.status)} ${first.body.toString()}`);
    const second = await post({ ...body, setupToken: secrets.ORVEN_SETUP_TOKEN });
    expect(second.status === 409, `second setup: ${String(second.status)}`);
  });

  async function login() {
    const response = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: admin.email, password: adminPassword }),
      signal: AbortSignal.timeout(10_000),
    });
    expect(response.status === 200, `login answered ${String(response.status)}`);
    const cookie = response.headers
      .getSetCookie()
      .find((c) => c.startsWith('__Host-orven_session='));
    expect(cookie !== undefined, 'no __Host- session cookie (Secure cookies in production)');
    session.cookie = cookie.split(';')[0];
    session.csrf = (await response.json()).csrfToken;
  }

  await step('auth: login with the setup administrator', login);

  await step('api: organization visible; media upload stored on the volume', async () => {
    const list = await http('/v1/organizations', { headers: { cookie: session.cookie } });
    expect(list.status === 200, `GET /v1/organizations: ${String(list.status)}`);
    const organizations = JSON.parse(list.body.toString()).data;
    organizationId = organizations.find((o) => o.name === 'Smoke Organization')?.id ?? '';
    expect(organizationId !== '', 'setup organization not listed');
    const form = new FormData();
    form.append('file', new Blob([PNG], { type: 'image/png' }), 'pixel.png');
    form.append('alt', 'smoke pixel');
    const upload = await http(`/v1/organizations/${organizationId}/media`, {
      method: 'POST',
      headers: { cookie: session.cookie, 'x-orven-csrf': session.csrf },
      body: form,
    });
    expect(upload.status === 201, `upload: ${String(upload.status)} ${upload.body.toString()}`);
    mediaPath = new URL(JSON.parse(upload.body.toString()).url).pathname;
    const file = await http(mediaPath);
    expect(file.status === 200 && file.body.equals(PNG), `media GET ${String(file.status)}`);
  });

  await step(
    'resilience: database outage gives readiness 503, recovers without restart',
    async () => {
      compose('stop', 'postgres');
      await waitFor('readiness 503', async () => (await statusOf('/health/ready')) === 503, 30_000);
      expect((await statusOf('/health')) === 200, 'liveness failed during the outage');
      compose('start', 'postgres');
      await waitFor('readiness 200', async () => (await statusOf('/health/ready')) === 200, 90_000);
    },
  );

  await step('persistence: data and media survive a server restart', async () => {
    compose('restart', 'orven');
    await waitFor(
      'readiness after restart',
      async () => (await statusOf('/health/ready')) === 200,
      90_000,
    );
    await login();
    const list = await http('/v1/organizations', { headers: { cookie: session.cookie } });
    const ids = JSON.parse(list.body.toString()).data.map((o) => o.id);
    expect(ids.includes(organizationId), 'organization lost after restart');
    const file = await http(mediaPath);
    expect(file.status === 200 && file.body.equals(PNG), 'media lost after restart');
  });

  await step('shutdown: SIGTERM stops the server cleanly (exit 0)', () => {
    compose('stop', 'orven');
    const exitCode = docker('inspect', '--format', '{{.State.ExitCode}}', `${project}-orven-1`);
    expect(exitCode === '0', `server exited with ${exitCode}`);
  });

  await step('logs: no generated secret appears in any container log', () => {
    const logs = compose('logs', '--no-color');
    const leaked = Object.entries({ ...secrets, ADMIN_PASSWORD: adminPassword })
      .filter(([, value]) => logs.includes(value))
      .map(([key]) => key);
    expect(leaked.length === 0, `leaked: ${leaked.join(', ')}`);
  });
} finally {
  if (failed) {
    const logs = composeStatus('logs', '--no-color', '--tail', '200');
    console.error(`\n--- compose logs (secrets masked) ---\n${mask(logs.output)}`);
  }
  if (keep) {
    console.log(`Kept: docker ${composeArgs.join(' ')} ... (files in ${dir})`);
  } else {
    composeStatus('down', '--volumes', '--remove-orphans');
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\n${results.join('\n')}`);
process.exit(failed ? 1 : 0);
