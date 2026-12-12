import { spawn } from 'node:child_process';
import { expect, test } from '@playwright/test';

/**
 * Start-up checks against the production build the web server already made. Each case starts
 * its own `vite preview` with a chosen environment and expects it to refuse to start: a
 * production server must never fall back to the unauthenticated demo.
 */

interface Outcome {
  exitCode: number | null;
  output: string;
  /** True when the server was still running at the deadline (and was then stopped). */
  stillRunning: boolean;
}

function startPreview(env: Record<string, string | undefined>, port: number): Promise<Outcome> {
  const childEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith('ORVEN_SHOWCASE_') && key !== 'NODE_ENV') {
      childEnv[key] = value;
    }
  }
  for (const [key, value] of Object.entries(env)) if (value !== undefined) childEnv[key] = value;

  return new Promise((resolve) => {
    const child = spawn(
      'pnpm',
      ['exec', 'vite', 'preview', '--port', String(port), '--strictPort', '--bypass-lock'],
      {
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    let stillRunning = false;
    const deadline = setTimeout(() => {
      stillRunning = true;
      child.kill('SIGTERM');
    }, 20_000);
    child.on('exit', (exitCode) => {
      clearTimeout(deadline);
      resolve({ exitCode, output, stillRunning });
    });
  });
}

test.describe('production start-up (fail closed)', () => {
  test.describe.configure({ timeout: 60_000 });

  test('refuses to start without ORVEN_SHOWCASE_MODE', async () => {
    const outcome = await startPreview({}, 3191);
    expect(outcome.stillRunning).toBe(false);
    expect(outcome.exitCode).not.toBe(0);
    expect(outcome.output).toContain('ORVEN_SHOWCASE_MODE must be set in production');
  });

  test('refuses to start with a blank ORVEN_SHOWCASE_MODE', async () => {
    const outcome = await startPreview({ ORVEN_SHOWCASE_MODE: ' ' }, 3192);
    expect(outcome.stillRunning).toBe(false);
    expect(outcome.output).toContain('ORVEN_SHOWCASE_MODE must be set in production');
  });

  test('refuses to start with an invalid ORVEN_SHOWCASE_MODE', async () => {
    const outcome = await startPreview({ ORVEN_SHOWCASE_MODE: 'public' }, 3193);
    expect(outcome.stillRunning).toBe(false);
    expect(outcome.output).toContain('ORVEN_SHOWCASE_MODE must be one of demo, connected.');
  });

  test('refuses insecure cookies: production needs HTTPS', async () => {
    const outcome = await startPreview(
      {
        ORVEN_SHOWCASE_MODE: 'connected',
        ORVEN_API_URL: 'https://cms.example.com',
        ORVEN_SHOWCASE_COOKIE_SECURE: 'false',
      },
      3195,
    );
    expect(outcome.stillRunning).toBe(false);
    expect(outcome.output).toContain(
      'ORVEN_SHOWCASE_COOKIE_SECURE must not be false in production',
    );
  });

  test('refuses an incomplete connected configuration', async () => {
    const outcome = await startPreview({ ORVEN_SHOWCASE_MODE: 'connected' }, 3194);
    expect(outcome.stillRunning).toBe(false);
    expect(outcome.output).toContain('ORVEN_API_URL');
  });
});
