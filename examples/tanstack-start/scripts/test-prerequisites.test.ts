import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  MissingPrerequisiteError,
  STRICT_ENV,
  checkPrerequisite,
  prerequisitesRequired,
} from '../e2e/prerequisites';

/**
 * Both TanStack Start jobs are required checks. These tests make sure a missing prerequisite (a
 * viewer account, a second organization, live-suite variables) cannot let them report green
 * with tests silently skipped, and that both jobs keep running the React and Redact suites.
 */

const example = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(join(example, path), 'utf8');

describe('checkPrerequisite', () => {
  it('does nothing when the prerequisite is present', () => {
    const skip = vi.fn();
    checkPrerequisite(true, 'viewer', { strict: true, skip });
    checkPrerequisite(true, 'viewer', { strict: false, skip });
    expect(skip).not.toHaveBeenCalled();
  });

  it('fails a missing prerequisite in strict mode instead of skipping', () => {
    const skip = vi.fn();
    expect(() => checkPrerequisite(false, 'viewer account', { strict: true, skip })).toThrow(
      MissingPrerequisiteError,
    );
    expect(skip).not.toHaveBeenCalled();
  });

  it('skips a missing prerequisite in local runs', () => {
    const skip = vi.fn();
    checkPrerequisite(false, 'viewer account', { strict: false, skip });
    expect(skip).toHaveBeenCalledWith('viewer account');
  });

  it('is strict only for the exact value true', () => {
    expect(prerequisitesRequired({ [STRICT_ENV]: 'true' })).toBe(true);
    for (const value of [undefined, '', 'false', '1', 'TRUE', 'yes']) {
      expect(prerequisitesRequired({ [STRICT_ENV]: value })).toBe(false);
    }
  });
});

describe('connected specs', () => {
  const dir = join(example, 'e2e/connected');
  const specs = readdirSync(dir).filter((file) => file.endsWith('.spec.ts'));

  it('exist', () => {
    expect(specs.length).toBeGreaterThan(0);
  });

  it.each(specs)('%s skips only through requirePrerequisite', (file) => {
    const source = readFileSync(join(dir, file), 'utf8');
    // A raw skip or fixme would report green in CI with the test not run.
    expect(source).not.toMatch(/\btest\s*\.\s*(skip|fixme)\s*\(/);
    expect(source).not.toMatch(/\b(describe|it)\s*\.\s*(skip|skipIf|todo)\b/);
    expect(source).not.toMatch(/\btest\s*\.\s*describe\s*\.\s*(skip|fixme)\b/);
    // The old pattern returned early from a test when the viewer was missing.
    expect(source).not.toMatch(/if\s*\(\s*!VIEWER\s*\)\s*return/);
  });

  it('the connected config refuses to run in CI without strict mode', () => {
    const config = read('playwright.connected.config.ts');
    expect(config).toMatch(/process\.env\.CI && !prerequisitesRequired\(\)/);
  });

  it('the live suite fails in strict mode without its variables', () => {
    const live = read('src/server/orven/orven.live.test.ts');
    expect(live).toMatch(/if \(!enabled && prerequisitesRequired\(\)\)\s*\{\s*throw/);
  });
});

/** The jobs of `.github/workflows/ci.yml`, by display name: each job's lines, indented 2. */
function workflowJobs(): Map<string, string> {
  const lines = readFileSync(join(example, '../../.github/workflows/ci.yml'), 'utf8').split('\n');
  const start = lines.indexOf('jobs:');
  expect(start).toBeGreaterThan(-1);
  const jobs = new Map<string, string>();
  let current: string[] = [];
  const flush = () => {
    const name = current
      .join('\n')
      .match(/^ {4}name:\s*(.+)$/m)?.[1]
      ?.trim();
    if (name) jobs.set(name, current.join('\n'));
  };
  for (const line of lines.slice(start + 1)) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(line)) {
      flush();
      current = [line];
    } else if (/^\S/.test(line)) {
      break;
    } else {
      current.push(line);
    }
  }
  flush();
  return jobs;
}

describe('CI jobs of the example (required checks)', () => {
  const jobs = workflowJobs();
  const demo = jobs.get('TanStack Start example (demo mode)') ?? '';
  const connected = jobs.get('TanStack Start example (connected mode)') ?? '';

  it('both jobs exist under their required check names', () => {
    expect(demo).not.toBe('');
    expect(connected).not.toBe('');
  });

  it('neither job can be switched off by a job-level condition', () => {
    // GitHub counts a skipped required check as passing.
    for (const job of [demo, connected]) expect(job).not.toMatch(/^ {4}if:/m);
  });

  it('the demo job runs the React and the Redact suites', () => {
    expect(demo).toMatch(/run: pnpm test:e2e\s*$/m);
    expect(demo).toMatch(/run: pnpm build:redact\s*$/m);
    expect(demo).toMatch(/run: pnpm test:e2e:redact\s*$/m);
  });

  it('the connected job runs the live, React and Redact suites in strict mode', () => {
    expect(connected).toMatch(new RegExp(`^ {6}${STRICT_ENV}: 'true'$`, 'm'));
    // Set once, at job level: a step-level env could turn strict mode (or CI) off for one suite.
    expect(connected.match(new RegExp(STRICT_ENV, 'g'))).toHaveLength(1);
    expect(connected).not.toMatch(/^ {10}CI:/m);
    expect(connected).toMatch(/run: pnpm test:live\s*$/m);
    expect(connected).toMatch(/run: pnpm test:e2e:connected\s*$/m);
    expect(connected).toMatch(/run: pnpm test:e2e:connected:redact\s*$/m);
  });

  it('the connected job provides every prerequisite the specs ask for', () => {
    expect(connected).toMatch(/ORVEN_E2E_VIEWER_EMAIL:/);
    expect(connected).toMatch(/ORVEN_E2E_VIEWER_PASSWORD/);
    expect(connected).toMatch(/--permission platform:create-organization/);
    for (const name of ['ORVEN_LIVE_API_URL', 'ORVEN_LIVE_EMAIL', 'ORVEN_LIVE_PASSWORD']) {
      expect(connected).toContain(`${name}:`);
    }
  });

  it('the workflow runs on every pull request, without filters', () => {
    const workflow = readFileSync(join(example, '../../.github/workflows/ci.yml'), 'utf8');
    expect(workflow).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n\n/m);
  });
});
