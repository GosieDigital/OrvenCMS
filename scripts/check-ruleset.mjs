// Guard for the main-branch ruleset (owner decision D1, P3-00). The ruleset
// is applied in GitHub settings by the owner (this repository's automation
// cannot write settings); `.github/rulesets/main.json` is the reviewed source
// that is imported there. This check keeps it honest:
//   - every required status check names a job that exists in a workflow, so a
//     renamed job cannot silently block every merge or drop out of the gate;
//   - the approved protections stay in the file (no bypass actors, no force
//     push, no deletion, linear history, pull requests with resolved
//     conversations, squash only, up-to-date branches).
// It cannot prove what GitHub has actually applied; see
// docs/operations/repository-settings.md for the read-back commands.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const GITHUB_ACTIONS_APP_ID = 15368;

/** Job display names (`name:` directly under a job) in a workflow file. */
export function jobNames(text) {
  const names = [];
  let inJobs = false;
  let inJob = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) {
      inJobs = /^jobs:\s*$/.test(line);
      inJob = false;
      continue;
    }
    if (!inJobs) continue;
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(line)) {
      inJob = true;
      continue;
    }
    const match = inJob ? /^ {4}name:\s*['"]?(.+?)['"]?\s*$/.exec(line) : null;
    if (match) names.push(match[1]);
  }
  return names;
}

export function checkRuleset(ruleset, availableJobs) {
  const problems = [];
  const rule = (type) => ruleset.rules?.find((r) => r.type === type);
  if (ruleset.enforcement !== 'active') problems.push('enforcement must be "active"');
  if (JSON.stringify(ruleset.conditions?.ref_name?.include) !== '["~DEFAULT_BRANCH"]')
    problems.push('the ruleset must target ~DEFAULT_BRANCH');
  if ((ruleset.bypass_actors ?? []).length > 0) problems.push('bypass_actors must be empty');
  for (const type of ['deletion', 'non_fast_forward', 'required_linear_history']) {
    if (!rule(type)) problems.push(`missing rule "${type}"`);
  }
  const pr = rule('pull_request')?.parameters;
  if (!pr) problems.push('missing rule "pull_request"');
  else {
    if (pr.required_review_thread_resolution !== true)
      problems.push('pull_request.required_review_thread_resolution must be true');
    if (JSON.stringify(pr.allowed_merge_methods) !== '["squash"]')
      problems.push('pull_request.allowed_merge_methods must be ["squash"]');
    if (!Number.isInteger(pr.required_approving_review_count))
      problems.push('pull_request.required_approving_review_count must be an integer');
  }
  const checks = rule('required_status_checks')?.parameters;
  if (!checks) problems.push('missing rule "required_status_checks"');
  else {
    if (checks.strict_required_status_checks_policy !== true)
      problems.push('required_status_checks must require up-to-date branches (strict)');
    const contexts = checks.required_status_checks ?? [];
    if (contexts.length === 0) problems.push('no required status checks');
    for (const check of contexts) {
      if (!availableJobs.includes(check.context))
        problems.push(`required check "${check.context}" is not a job name in .github/workflows`);
      if (check.integration_id !== GITHUB_ACTIONS_APP_ID)
        problems.push(
          `required check "${check.context}" must be bound to GitHub Actions (integration_id ${String(GITHUB_ACTIONS_APP_ID)})`,
        );
    }
  }
  return problems;
}

function main() {
  const workflows = execFileSync('git', ['ls-files', '-z', '.github/workflows'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => /\.ya?ml$/.test(file));
  const jobs = workflows.flatMap((file) => jobNames(readFileSync(`${root}/${file}`, 'utf8')));
  const ruleset = JSON.parse(readFileSync(`${root}/.github/rulesets/main.json`, 'utf8'));
  const problems = checkRuleset(ruleset, jobs);
  if (problems.length > 0) {
    console.error(`Ruleset check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`Ruleset OK (${String(jobs.length)} workflow jobs).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
