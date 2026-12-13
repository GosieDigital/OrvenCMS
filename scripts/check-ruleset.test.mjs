import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  REQUIRED_CHECKS,
  checkRuleset,
  checkWorkflows,
  jobNames,
  parseWorkflow,
} from './check-ruleset.mjs';

const committed = JSON.parse(
  readFileSync(new URL('../.github/rulesets/main.json', import.meta.url), 'utf8'),
);
const workflows = new URL('../.github/workflows/', import.meta.url);
const workflowFiles = readdirSync(workflows)
  .filter((file) => /\.ya?ml$/.test(file))
  .map((file) => ({ file, text: readFileSync(new URL(file, workflows), 'utf8') }));
const jobs = workflowFiles.flatMap(({ text }) => jobNames(text));
const clone = () => structuredClone(committed);

test('reads job display names from a workflow', () => {
  const text = [
    'name: CI',
    'on: push',
    'jobs:',
    '  a:',
    '    name: First job',
    '    steps:',
    '      - name: not a job',
    '  b:',
    "    name: 'Second job'",
    'env:',
    '  name: not a job either',
  ].join('\n');
  assert.deepEqual(jobNames(text), ['First job', 'Second job']);
});

test('the committed ruleset passes against the committed workflows', () => {
  assert.deepEqual(checkRuleset(committed, jobs), []);
});

test('the committed ruleset requires exactly the six approved checks', () => {
  const listed = committed.rules
    .find((r) => r.type === 'required_status_checks')
    .parameters.required_status_checks.map((check) => check.context);
  assert.equal(REQUIRED_CHECKS.length, 6);
  assert.deepEqual([...listed].sort(), [...REQUIRED_CHECKS].sort());
});

test('dropping an approved check from both the workflow and the ruleset fails', () => {
  for (const dropped of [
    'TanStack Start example (demo mode)',
    'TanStack Start example (connected mode)',
  ]) {
    const ruleset = clone();
    const checks = ruleset.rules.find((r) => r.type === 'required_status_checks').parameters;
    checks.required_status_checks = checks.required_status_checks.filter(
      (check) => check.context !== dropped,
    );
    const remainingJobs = jobs.filter((job) => job !== dropped);
    assert.match(
      checkRuleset(ruleset, remainingJobs).join('\n'),
      new RegExp(`approved required check "${dropped.replace(/[()]/g, '\\$&')}" is missing`),
    );
  }
});

test('a workflow job missing from the required checks fails', () => {
  assert.match(
    checkRuleset(committed, [...jobs, 'New job']).join('\n'),
    /workflow job "New job" is not a required check/,
  );
});

test('a required check that is not a job fails', () => {
  const ruleset = clone();
  ruleset.rules
    .find((r) => r.type === 'required_status_checks')
    .parameters.required_status_checks.push({ context: 'Renamed job', integration_id: 15368 });
  assert.match(checkRuleset(ruleset, jobs).join('\n'), /"Renamed job" is not a job name/);
});

test('weakening the ruleset fails', () => {
  const cases = [
    [(r) => r.bypass_actors.push({ actor_type: 'RepositoryRole', actor_id: 5 }), /bypass_actors/],
    [(r) => (r.rules = r.rules.filter((x) => x.type !== 'non_fast_forward')), /non_fast_forward/],
    [(r) => (r.rules = r.rules.filter((x) => x.type !== 'deletion')), /"deletion"/],
    [(r) => (r.rules = r.rules.filter((x) => x.type !== 'pull_request')), /"pull_request"/],
    [
      (r) =>
        (r.rules.find((x) => x.type === 'pull_request').parameters.allowed_merge_methods = [
          'squash',
          'merge',
        ]),
      /allowed_merge_methods/,
    ],
    [
      (r) =>
        (r.rules.find(
          (x) => x.type === 'pull_request',
        ).parameters.required_review_thread_resolution = false),
      /thread_resolution/,
    ],
    [
      (r) =>
        (r.rules.find(
          (x) => x.type === 'required_status_checks',
        ).parameters.strict_required_status_checks_policy = false),
      /strict/,
    ],
    [
      (r) =>
        delete r.rules.find((x) => x.type === 'required_status_checks').parameters
          .required_status_checks[0].integration_id,
      /integration_id/,
    ],
    [(r) => (r.enforcement = 'evaluate'), /enforcement/],
    [(r) => (r.target = 'tag'), /target must be "branch"/],
    [(r) => (r.conditions.ref_name.exclude = ['refs/heads/main']), /exclude must be empty/],
    [(r) => (r.conditions.ref_name.include = ['~DEFAULT_BRANCH']), /refs\/heads\/main/],
    [(r) => (r.conditions.ref_name.include = ['~ALL']), /refs\/heads\/main/],
    [
      (r) => (r.conditions.ref_name.include = ['refs/heads/main', 'refs/heads/release']),
      /refs\/heads\/main/,
    ],
    [(r) => (r.id = 1), /unsupported top-level property "id"/],
    [(r) => delete r.name, /name is required/],
    [
      (r) =>
        (r.rules.find(
          (x) => x.type === 'pull_request',
        ).parameters.require_extra_approval_for_unattributed_changes = false),
      /require_extra_approval_for_unattributed_changes/,
    ],
    [
      (r) =>
        delete r.rules.find((x) => x.type === 'pull_request').parameters.require_code_owner_review,
      /require_code_owner_review must be a boolean/,
    ],
    [
      (r) =>
        r.rules
          .find((x) => x.type === 'required_status_checks')
          .parameters.required_status_checks.pop(),
      /is not a required check/,
    ],
    [
      (r) =>
        (r.rules.find(
          (x) => x.type === 'required_status_checks',
        ).parameters.do_not_enforce_on_create = true),
      /do_not_enforce_on_create/,
    ],
    [(r) => r.rules.push({ type: 'deletion' }), /duplicate rule/],
    [
      (r) =>
        (r.rules.find((x) => x.type === 'pull_request').parameters.dismiss_stale_reviews_on_push =
          false),
      /dismiss_stale_reviews_on_push/,
    ],
    [
      (r) =>
        (r.rules.find((x) => x.type === 'pull_request').parameters.required_approving_review_count =
          -1),
      /required_approving_review_count/,
    ],
    [
      (r) => {
        const pr = r.rules.find((x) => x.type === 'pull_request').parameters;
        pr.required_approving_review_count = 11;
        pr.require_last_push_approval = true;
      },
      /required_approving_review_count/,
    ],
    [
      (r) =>
        (r.rules.find((x) => x.type === 'pull_request').parameters.required_approving_review_count =
          1),
      /require_last_push_approval/,
    ],
    [
      (r) => {
        const list = r.rules.find((x) => x.type === 'required_status_checks').parameters
          .required_status_checks;
        list.push({ ...list[0] });
      },
      /duplicate required check/,
    ],
  ];
  for (const [mutate, expected] of cases) {
    const ruleset = clone();
    mutate(ruleset);
    assert.match(checkRuleset(ruleset, jobs).join('\n'), expected);
  }
});

test('one human approval with last-push approval is an accepted configuration', () => {
  const ruleset = clone();
  const pr = ruleset.rules.find((x) => x.type === 'pull_request').parameters;
  pr.required_approving_review_count = 1;
  pr.require_last_push_approval = true;
  assert.deepEqual(checkRuleset(ruleset, jobs), []);
});

test('the committed workflows let every required job report on every pull request', () => {
  assert.ok(workflowFiles.length >= 2, 'all workflow files are read, not only ci.yml');
  assert.deepEqual(checkWorkflows(workflowFiles), []);
  assert.ok(jobs.includes('Docker image (build, smoke, scan)'), 'jobs of docker.yml are found');
});

const workflow = (on, jobLines) =>
  ['name: W', ...on, 'permissions:', '  contents: read', 'jobs:', ...jobLines].join('\n');
const job = ['  build:', '    name: Build', '    runs-on: ubuntu-latest'];

test('reads pull_request triggers in block and inline form', () => {
  assert.deepEqual(parseWorkflow(workflow(['on:', '  pull_request:'], job)).pullRequest, {
    present: true,
    filtered: false,
    unparsed: false,
  });
  assert.equal(
    parseWorkflow(workflow(['on: [push, pull_request]'], job)).pullRequest.present,
    true,
  );
  assert.equal(parseWorkflow(workflow(['on: pull_request'], job)).pullRequest.present, true);
  assert.equal(parseWorkflow(workflow(['on:', '  push:'], job)).pullRequest.present, false);
});

test('diagnostic steps that run only on failure or always are allowed', () => {
  const steps = [
    '    steps:',
    '      - run: pnpm test',
    '      - if: failure()',
    '        run: cat log',
    '      - name: Upload',
    '        if: always()',
    '        uses: actions/upload-artifact@0123456789abcdef0123456789abcdef01234567 # v1',
  ];
  assert.deepEqual(
    checkWorkflows([
      { file: 'w.yml', text: workflow(['on:', '  pull_request:'], [...job, ...steps]) },
    ]),
    [],
  );
});

test('workflow changes that could switch a required check off fail', () => {
  const cases = [
    [workflow(['on:', '  push:'], job), /without a pull_request trigger/],
    [workflow(['on:', '  pull_request:', '    paths:', "      - 'src/**'"], job), /filters/],
    [workflow(['on:', '  pull_request:', '    branches: [main]'], job), /filters/],
    [workflow(['on:', '  pull_request:', '    types: [opened]'], job), /filters/],
    [workflow(['on:', '  pull_request: { branches: [main] }'], job), /could not be read/],
    [
      workflow(['on:', '  pull_request:'], [...job, "    if: github.event_name == 'push'"]),
      /job-level if:/,
    ],
    [
      workflow(['on:', '  pull_request:'], ['  build:', '    runs-on: ubuntu-latest']),
      /no explicit name/,
    ],
    // A skipped or swallowed test step leaves a required check green (review of #29).
    [
      workflow(
        ['on:', '  pull_request:'],
        [...job, '    steps:', '      - if: ${{ false }}', '        run: pnpm test'],
      ),
      /step with if: \$\{\{ false \}\}/,
    ],
    [
      workflow(
        ['on:', '  pull_request:'],
        [...job, '    steps:', '      - run: pnpm test', "        if: github.event_name == 'push'"],
      ),
      /step with if: github.event_name == 'push'/,
    ],
    [
      workflow(
        ['on:', '  pull_request:'],
        [...job, '    steps:', '      - run: pnpm test', '        continue-on-error: true'],
      ),
      /continue-on-error/,
    ],
    [
      workflow(['on:', '  pull_request:'], [...job, '    continue-on-error: true']),
      /continue-on-error/,
    ],
    // failure() and always() are for diagnostics: on a test step, failure() skips the suite.
    [
      workflow(
        ['on:', '  pull_request:'],
        [...job, '    steps:', '      - run: pnpm install', '        if: failure()'],
      ),
      /if: failure\(\) step that is not diagnostics-only \(its run: calls pnpm\)/,
    ],
    [
      workflow(
        ['on:', '  pull_request:'],
        [
          ...job,
          '    steps:',
          '      - if: ${{ failure() }}',
          '        working-directory: examples/tanstack-start',
          '        run: |',
          '          echo start',
          '          pnpm test:e2e:connected',
        ],
      ),
      /if: \$\{\{ failure\(\) \}\} step that is not diagnostics-only \(its run: calls pnpm\)/,
    ],
    [
      workflow(
        ['on:', '  pull_request:'],
        [...job, '    steps:', '      - if: always()', '        run: npx playwright test'],
      ),
      /not diagnostics-only \(its run: calls npx\)/,
    ],
    // A flow-style step is not read, so it cannot be trusted.
    [
      workflow(
        ['on:', '  pull_request:'],
        [...job, '    steps:', '      - { run: pnpm test, if: false }'],
      ),
      /could not be read/,
    ],
  ];
  for (const [text, expected] of cases) {
    assert.match(checkWorkflows([{ file: 'w.yml', text }]).join('\n'), expected);
  }
  // Key spellings YAML (and GitHub) read the same way must not slip through (review of #35).
  const probes = [
    [workflow(['on:', '  pull_request:'], [...job, '    "if": false']), /job-level if:/],
    [workflow(['on:', '  pull_request:'], [...job, "    'if': false"]), /job-level if:/],
    [workflow(['on:', '  pull_request:'], [...job, '    if : false']), /job-level if:/],
    [workflow(['on:', '  pull_request:', '    "paths": [docs/**]'], job), /filters/],
    [workflow(['on:', '  pull_request:', "    'branches': [nope]"], job), /filters/],
    [workflow(['on:', '  pull_request:', '    <<: *filters'], job), /could not be read/],
    [workflow(['on:', '  pull_request:'], [...job, '    <<: *defaults']), /could not be read/],
    [
      workflow(['on:', '  pull_request:'], [...job, '    ? if', '    : false']),
      /could not be read/,
    ],
    [
      workflow(['on:', '  pull_request:'], ['  build: { name: Build, if: false }']),
      /could not be read/,
    ],
    [workflow(['on: { pull_request: { paths: [x] } }'], job), /could not be read/],
    // Escaped and tagged spellings of if: (second review of #35).
    [workflow(['on:', '  pull_request:'], [...job, '    "i\\x66": false']), /could not be read/],
    [workflow(['on:', '  pull_request:'], [...job, '    "\\u0069f": false']), /could not be read/],
    [workflow(['on:', '  pull_request:'], [...job, '    !!str if: false']), /could not be read/],
  ];
  for (const [text, expected] of probes) {
    assert.match(checkWorkflows([{ file: 'w.yml', text }]).join('\n'), expected, text);
  }
  // Four-space indentation is read the same way.
  assert.match(
    checkWorkflows([
      {
        file: 'w.yml',
        text: [
          'on:',
          '    pull_request:',
          'jobs:',
          '    build:',
          '        name: Build',
          '        if: false',
        ].join('\n'),
      },
    ]).join('\n'),
    /job-level if:/,
  );
  // A step-level always() on a diagnostics step is fine.
  assert.deepEqual(
    checkWorkflows([
      {
        file: 'w.yml',
        text: workflow(
          ['on:', '  pull_request:'],
          [...job, '    steps:', '      - if: always()', '        run: echo done'],
        ),
      },
    ]),
    [],
  );
});

test('comments do not hide jobs or break the trigger', () => {
  const text = [
    'on:',
    '  pull_request: # every pull request',
    'jobs:',
    '# the gate',
    '  build:',
    '    name: Build # shown in GitHub',
    '    runs-on: ubuntu-latest',
  ].join('\n');
  assert.deepEqual(checkWorkflows([{ file: 'w.yml', text }]), []);
  assert.deepEqual(jobNames(text), ['Build']);
});

// Failure-only and always-run steps are diagnostics: an allow-list of actions and commands, so a
// build, vulnerability scan or test cannot hide behind if: failure() (second review of #29).
const P = '0123456789abcdef0123456789abcdef01234567';
const guarded = (condition, stepLines) =>
  workflow(
    ['on:', '  pull_request:'],
    [...job, '    steps:', '      - run: pnpm test', `      - if: ${condition}`, ...stepLines],
  );
const verdict = (text) => checkWorkflows([{ file: 'w.yml', text }]).join('\n');

test('diagnostics-only failure and always steps are allowed', () => {
  for (const text of [
    guarded('failure()', [
      `        uses: actions/upload-artifact@${P} # v7`,
      '        with:',
      '          path: out',
    ]),
    guarded('always()', ['        run: cat "$RUNNER_TEMP/orven.log"']),
    guarded('${{ failure() }}', [
      '        run: |',
      '          docker logs orven-ci 2>&1 | tail -n 200',
      '          cat "$RUNNER_TEMP/orven.log" &> /dev/stderr',
      '          ls -la "$RUNNER_TEMP"; echo done',
    ]),
  ])
    assert.equal(verdict(text), '');
});

test('a build, scan or test step cannot be made failure-only or always-run', () => {
  const cases = [
    // The Docker build and vulnerability gate (docker.yml) behind if: failure().
    [
      [
        '        run: |',
        '          set -euo pipefail',
        '          docker buildx build --file Dockerfile .',
      ],
      /calls set/,
    ],
    [['        run: docker buildx build --file Dockerfile .'], /calls docker/],
    [
      ['        run: |', '          docker run --rm "$TRIVY_IMAGE" image --exit-code 1 x.tar'],
      /calls docker/,
    ],
    [[`        uses: aquasecurity/trivy-action@${P}`], /not an allowed diagnostic action/],
    [[`        uses: docker/build-push-action@${P}`], /not an allowed diagnostic action/],
    [
      ['        uses: actions/upload-artifact@v7'],
      /not an allowed diagnostic action pinned by commit/,
    ],
    [['        run: node infrastructure/docker/smoke-test.mjs'], /calls node/],
    [['        run: bash -c "pnpm test"'], /calls bash/],
    [['        run: cat log | sh'], /calls sh/],
    [['        run: echo $(pnpm test)'], /command substitution/],
    [['        run: cat log', '        shell: bash -c "pnpm test" {0}'], /it sets shell/],
    [['        run: cat log', '        env:', '          BASH_ENV: ./tests.sh'], /it sets env/],
    [['        name: nothing'], /neither uses: nor run:/],
    // Review of 5bcfa4d: a single & and ${{ }} expressions.
    [['        run: echo smoke & node infrastructure/docker/smoke-test.mjs'], /calls node/],
    [['        run: echo start &pnpm test:e2e:connected'], /calls pnpm/],
    [['        run: cat ${{ env.SMOKE }}'], /\$\{\{ \}\} expression/],
  ];
  for (const condition of ['failure()', 'always()', '${{ failure() }}'])
    for (const [lines, expected] of cases) {
      const result = verdict(guarded(condition, lines));
      assert.match(result, /not diagnostics-only/, `${condition} ${lines.join(' / ')}`);
      assert.match(result, expected, `${condition} ${lines.join(' / ')}`);
    }
});

test('the real Docker build and vulnerability gate cannot be made failure-only', () => {
  const docker = workflowFiles.find(({ file }) => file === 'docker.yml');
  assert.ok(docker, 'docker.yml is read');
  for (const step of ['Build (linux/amd64', 'Vulnerability gate', 'Smoke test']) {
    const marker = `      - name: ${step}`;
    assert.ok(docker.text.includes(marker), `docker.yml has the step "${step}"`);
    const text = docker.text
      .split('\n')
      .flatMap((line) => (line.startsWith(marker) ? [line, '        if: failure()'] : [line]))
      .join('\n');
    const result = checkWorkflows([{ file: 'docker.yml', text }]).join('\n');
    assert.match(
      result,
      /Docker image \(build, smoke, scan\)" has an if: failure\(\) step that is not diagnostics-only/,
      step,
    );
  }
  // The smoke test disguised behind a harmless first command (review of 5bcfa4d). Its env: block
  // is dropped so that only the & separator can catch it.
  const smoke = /( {6}- name: Smoke test.*\n)(?: {8}env:\n(?: {10}.*\n)*)?( {8}run: )(node .*)/;
  assert.match(docker.text, smoke, 'docker.yml runs the smoke test');
  const disguised = docker.text.replace(smoke, '$1        if: failure()\n$2echo smoke & $3');
  assert.match(
    checkWorkflows([{ file: 'docker.yml', text: disguised }]).join('\n'),
    /not diagnostics-only \(its run: calls node\)/,
  );
});
