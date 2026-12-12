// Guard for the main-branch ruleset (owner decision D1, P3-00). The ruleset
// is applied in GitHub settings by the owner (this repository's automation
// cannot write settings); `.github/rulesets/main.json` is the reviewed source
// that is imported there. This check keeps it honest:
//   - the required status checks are exactly the workflow jobs (minus the
//     documented OPTIONAL_JOBS), so a renamed job cannot silently block every
//     merge, and a job cannot be added to CI or dropped from the ruleset
//     without the other changing too;
//   - the approved protections stay in the file (no bypass actors, no force
//     push, no deletion, linear history, pull requests with resolved
//     conversations, squash only, up-to-date branches).
// It cannot prove what GitHub has actually applied; see
// docs/operations/repository-settings.md for the read-back commands.
// Job names are the explicit `name:` of each job. Every job must have one (its
// check context would otherwise be its id, which a rename silently changes).
// A required job must also be able to report on every pull request: its
// workflow must trigger on `pull_request` without branch, path or type
// filters, and the job must have no job-level `if:` (GitHub counts a skipped
// required check as passing, so an `if:` could switch a gate off).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const GITHUB_ACTIONS_APP_ID = 15368;
/** Workflow jobs that are deliberately not required checks (none today). */
export const OPTIONAL_JOBS = [];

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

/**
 * The parts of a workflow file this guard needs: whether it runs on every pull
 * request, and each job's id, display name and whether it has a job-level `if:`.
 * Line-based on purpose (no YAML dependency); the forms it does not understand
 * are reported as problems instead of being guessed.
 */
export function parseWorkflow(text) {
  const lines = text.split('\n');
  const jobs = [];
  let section = null;
  let job = null;
  let pullRequest = { present: false, filtered: false, unparsed: false };
  let inPullRequest = false;
  for (const line of lines) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^\S/.test(line)) {
      const top = /^(['"]?)(on|jobs|[A-Za-z0-9_-]+)\1:\s*(.*?)\s*$/.exec(line);
      section = top ? top[2] : null;
      job = null;
      inPullRequest = false;
      if (section === 'on' && top[3] !== '') {
        // Inline forms: `on: pull_request` or `on: [push, pull_request]`.
        const inline = top[3].replace(/[[\]\s]/g, '').split(',');
        if (inline.includes('pull_request')) pullRequest = { ...pullRequest, present: true };
        else if (top[3].startsWith('{')) pullRequest = { ...pullRequest, unparsed: true };
      }
      continue;
    }
    if (section === 'on') {
      const event = /^ {2}([A-Za-z_]+):\s*(.*?)\s*$/.exec(line);
      if (event) {
        inPullRequest = event[1] === 'pull_request';
        if (inPullRequest) {
          pullRequest = { ...pullRequest, present: true };
          if (event[2] !== '' && event[2] !== 'null' && event[2] !== '{}')
            pullRequest = { ...pullRequest, unparsed: true };
        }
        continue;
      }
      if (inPullRequest && /^ {4}(branches|branches-ignore|paths|paths-ignore|types):/.test(line))
        pullRequest = { ...pullRequest, filtered: true };
      continue;
    }
    if (section !== 'jobs') continue;
    const id = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (id) {
      job = { id: id[1], name: null, conditional: false };
      jobs.push(job);
      continue;
    }
    if (!job) continue;
    const name = /^ {4}name:\s*['"]?(.+?)['"]?\s*$/.exec(line);
    if (name) job.name = name[1];
    if (/^ {4}if:/.test(line)) job.conditional = true;
  }
  return { pullRequest, jobs };
}

/** Problems that would let a required check be skipped, renamed or never run. */
export function checkWorkflows(workflows) {
  const problems = [];
  for (const { file, text } of workflows) {
    const { pullRequest, jobs } = parseWorkflow(text);
    for (const job of jobs) {
      if (job.name === null) {
        problems.push(`${file}: job "${job.id}" has no explicit name:`);
        continue;
      }
      if (OPTIONAL_JOBS.includes(job.name)) continue;
      if (!pullRequest.present)
        problems.push(
          `${file}: required job "${job.name}" is in a workflow without a pull_request trigger`,
        );
      if (pullRequest.filtered)
        problems.push(
          `${file}: the pull_request trigger has branch, path or type filters, so required job "${job.name}" may never report`,
        );
      if (pullRequest.unparsed)
        problems.push(`${file}: the pull_request trigger could not be read; use the block form`);
      if (job.conditional)
        problems.push(
          `${file}: required job "${job.name}" has a job-level if: (a skipped required check counts as passing)`,
        );
    }
  }
  return problems;
}

export function checkRuleset(ruleset, availableJobs) {
  const problems = [];
  const rule = (type) => ruleset.rules?.find((r) => r.type === type);
  if (ruleset.enforcement !== 'active') problems.push('enforcement must be "active"');
  if (ruleset.target !== 'branch') problems.push('target must be "branch"');
  if (JSON.stringify(ruleset.conditions?.ref_name?.include) !== '["~DEFAULT_BRANCH"]')
    problems.push('the ruleset must target ~DEFAULT_BRANCH');
  if ((ruleset.conditions?.ref_name?.exclude ?? []).length > 0)
    problems.push('ref_name.exclude must be empty');
  const types = (ruleset.rules ?? []).map((r) => r.type);
  const repeated = types.filter((type, index) => types.indexOf(type) !== index);
  if (repeated.length > 0) problems.push(`duplicate rule(s): ${[...new Set(repeated)].join(', ')}`);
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
    if (
      !Number.isInteger(pr.required_approving_review_count) ||
      pr.required_approving_review_count < 0
    )
      problems.push('pull_request.required_approving_review_count must be an integer >= 0');
    if (pr.dismiss_stale_reviews_on_push !== true)
      problems.push('pull_request.dismiss_stale_reviews_on_push must be true');
    if (pr.required_approving_review_count >= 1 && pr.require_last_push_approval !== true)
      problems.push(
        'pull_request.require_last_push_approval must be true when approvals are required',
      );
  }
  const checks = rule('required_status_checks')?.parameters;
  if (!checks) problems.push('missing rule "required_status_checks"');
  else {
    if (checks.strict_required_status_checks_policy !== true)
      problems.push('required_status_checks must require up-to-date branches (strict)');
    if (checks.do_not_enforce_on_create !== false)
      problems.push('required_status_checks.do_not_enforce_on_create must be false');
    const contexts = checks.required_status_checks ?? [];
    if (contexts.length === 0) problems.push('no required status checks');
    const listed = contexts.map((check) => check.context);
    const doubled = listed.filter((context, index) => listed.indexOf(context) !== index);
    if (doubled.length > 0)
      problems.push(`duplicate required check(s): ${[...new Set(doubled)].join(', ')}`);
    for (const job of availableJobs) {
      if (!OPTIONAL_JOBS.includes(job) && !listed.includes(job))
        problems.push(
          `workflow job "${job}" is not a required check (add it, or list it in OPTIONAL_JOBS)`,
        );
    }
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
  const texts = workflows.map((file) => ({ file, text: readFileSync(`${root}/${file}`, 'utf8') }));
  const jobs = texts.flatMap(({ text }) => jobNames(text));
  const ruleset = JSON.parse(readFileSync(`${root}/.github/rulesets/main.json`, 'utf8'));
  const problems = [...checkWorkflows(texts), ...checkRuleset(ruleset, jobs)];
  if (problems.length > 0) {
    console.error(`Ruleset check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(
    `Ruleset OK (${String(jobs.length)} workflow jobs in ${String(texts.length)} workflow files).`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
