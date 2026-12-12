import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkRuleset, jobNames } from './check-ruleset.mjs';

const committed = JSON.parse(
  readFileSync(new URL('../.github/rulesets/main.json', import.meta.url), 'utf8'),
);
const workflows = new URL('../.github/workflows/', import.meta.url);
const jobs = readdirSync(workflows)
  .filter((file) => /\.ya?ml$/.test(file))
  .flatMap((file) => jobNames(readFileSync(new URL(file, workflows), 'utf8')));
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
  ];
  for (const [mutate, expected] of cases) {
    const ruleset = clone();
    mutate(ruleset);
    assert.match(checkRuleset(ruleset, jobs).join('\n'), expected);
  }
});
