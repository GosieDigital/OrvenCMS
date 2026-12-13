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
/**
 * The required checks the owner approved (six, Phase 3A.3). Each must stay a workflow job and a
 * required check: removing one from both the workflow and the ruleset would otherwise pass the
 * equality check below. Changing this list is an owner decision.
 */
export const REQUIRED_CHECKS = [
  'Lint, typecheck, unit tests, build',
  'Integration tests (PostgreSQL)',
  'End-to-end tests (Playwright)',
  'Docker image (build, smoke, scan)',
  'TanStack Start example (demo mode)',
  'TanStack Start example (connected mode)',
];

/**
 * The keys GitHub accepts on a job. Any other key at job level (an escaped,
 * tagged or otherwise unusual spelling of one of these, a merge key) is
 * reported instead of guessed: GitHub would reject a truly unknown key, so
 * this adds no false positives on valid workflows.
 */
const JOB_KEYS = new Set([
  'name',
  'needs',
  'runs-on',
  'if',
  'permissions',
  'environment',
  'concurrency',
  'outputs',
  'env',
  'defaults',
  'steps',
  'timeout-minutes',
  'strategy',
  'continue-on-error',
  'container',
  'services',
  'uses',
  'with',
  'secrets',
]);

/**
 * Step conditions that cannot keep a step from running when the job is green so far: `failure()`
 * steps only add diagnostics after a failure, `always()` steps run in every case. Any other step
 * `if:` in a required job could skip a test step and leave the check green.
 */
const STEP_CONDITIONS_THAT_CANNOT_SKIP = new Set([
  'failure()',
  'always()',
  '${{ failure() }}',
  '${{ always() }}',
]);

/**
 * A `failure()` or `always()` step exists only to collect diagnostics. On a build, scan or test
 * step, `if: failure()` skips that step while the job is green so far, so the check passes without
 * it (review of #29). Such a step is therefore allowed only in one of two shapes, and anything else
 * is reported:
 *
 * - `uses:` one of DIAGNOSTIC_ACTIONS (pinned by commit), with `with:` inputs;
 * - `run:` where every command is one of DIAGNOSTIC_COMMANDS (no command substitution).
 *
 * Its other keys are limited to DIAGNOSTIC_STEP_KEYS: `shell:` or `env:` (`BASH_ENV`) could run
 * something other than what `run:` shows.
 */
const DIAGNOSTIC_ACTIONS = ['actions/upload-artifact'];
const DIAGNOSTIC_COMMANDS = new Set(['cat', 'tail', 'head', 'echo', 'printf', 'ls', 'df', 'du']);
const DIAGNOSTIC_DOCKER_SUBCOMMANDS = new Set(['logs', 'ps', 'inspect']);
const DIAGNOSTIC_STEP_KEYS = new Set([
  'name',
  'id',
  'if',
  'uses',
  'with',
  'run',
  'working-directory',
  'timeout-minutes',
]);

/** Why a failure()/always() step is not a pure diagnostic step, or null when it is. */
function notDiagnostic(step) {
  const extra = step.keys.filter((key) => !DIAGNOSTIC_STEP_KEYS.has(key));
  if (extra.length > 0) return `it sets ${extra.join(', ')}`;
  if (step.uses !== null) {
    if (step.run !== null) return 'it has both uses: and run:';
    const action = /^([\w.-]+\/[\w.-]+)@[0-9a-f]{40}(\s|$)/.exec(step.uses);
    if (!action || !DIAGNOSTIC_ACTIONS.includes(action[1]))
      return `uses: ${step.uses} is not an allowed diagnostic action pinned by commit`;
    return null;
  }
  if (step.run === null) return 'it has neither uses: nor run:';
  if (/\$\(|`|[<>]\(/.test(step.run)) return 'its run: uses command substitution';
  // GitHub substitutes expressions into the script text before the shell runs it.
  if (step.run.includes('${{')) return 'its run: uses a ${{ }} expression';
  const script = step.run
    .replace(/^[|>][+-]?\d*\s*$/m, '')
    .replace(/\\\n/g, ' ')
    .replace(/\d*>&\d*-?|&>>?/g, '>') // descriptor redirections (2>&1, &>file) are not separators
    .split(/\n|&&|\|\||;|\||&/); // a single & runs the next command in parallel
  for (const raw of script) {
    const command = raw.trim();
    if (command === '' || command.startsWith('#')) continue;
    const [program, subcommand] = command.split(/\s+/);
    if (program === 'docker' && DIAGNOSTIC_DOCKER_SUBCOMMANDS.has(subcommand ?? '')) continue;
    if (!DIAGNOSTIC_COMMANDS.has(program)) return `its run: calls ${program}`;
  }
  return null;
}

/**
 * One `key: value` line of a block mapping: indentation, the key (quotes
 * removed, so `"if"`, `'if'` and `if :` all read as `if`) and the value with a
 * trailing comment removed. Returns null for anything else (sequence items,
 * `? ` complex keys, continuation lines).
 */
function mappingLine(line) {
  const match =
    /^( *)(?:"([^"]*)"|'([^']*)'|([^\s"'#?:-][^:#]*?|-[^\s:#][^:#]*?))\s*:(?:\s+(.*?))?\s*$/.exec(
      line,
    );
  if (!match) return null;
  let value = (match[5] ?? '').trim();
  if (/^["']/.test(value)) {
    const quoted = /^(["'])(.*)\1(\s+#.*)?$/.exec(value);
    value = quoted ? quoted[2] : value;
  } else {
    value = value.replace(/\s+#.*$/, '').replace(/^#.*$/, '');
  }
  return { indent: match[1].length, key: (match[2] ?? match[3] ?? match[4]).trim(), value };
}

/**
 * The parts of a workflow file this guard needs: whether it runs on every pull
 * request, and each job's id, display name and whether it has a job-level `if:`.
 * Line-based on purpose (no YAML dependency). It fails closed: a form it does
 * not understand (flow mappings, merge keys `<<`, complex keys `?`, anchors on
 * a job, job keys GitHub does not define, any key under `pull_request:`) is
 * reported, never guessed.
 */
export function parseWorkflow(text) {
  const jobs = [];
  let pullRequest = { present: false, filtered: false, unparsed: false };
  let section = null;
  let eventIndent = null;
  let inPullRequest = false;
  let jobIndent = null;
  let keyIndent = null;
  let job = null;
  for (const line of text.split('\n')) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const indent = /^ */.exec(line)[0].length;
    const entry = mappingLine(line);
    if (indent === 0) {
      section = entry?.key ?? null;
      eventIndent = null;
      inPullRequest = false;
      jobIndent = null;
      job = null;
      if (section === 'on' && entry.value !== '') {
        // Inline forms: `on: pull_request` or `on: [push, pull_request]`.
        if (/^[[\w]/.test(entry.value) && !/[{}&*]/.test(entry.value)) {
          const events = entry.value.replace(/[[\]\s]/g, '').split(',');
          if (events.includes('pull_request')) pullRequest = { ...pullRequest, present: true };
        } else {
          pullRequest = { ...pullRequest, unparsed: true };
        }
      }
      continue;
    }
    if (section === 'on') {
      eventIndent ??= indent;
      if (indent === eventIndent) {
        inPullRequest = entry?.key === 'pull_request';
        if (!entry) pullRequest = { ...pullRequest, unparsed: true };
        else if (inPullRequest) {
          pullRequest = { ...pullRequest, present: true };
          if (entry.value !== '' && entry.value !== 'null' && entry.value !== '{}')
            pullRequest = { ...pullRequest, unparsed: true };
        }
      } else if (inPullRequest && indent > eventIndent) {
        // Every key pull_request accepts (branches, branches-ignore, paths,
        // paths-ignore, types) narrows it; anything else is not understood.
        if (entry && /^(branches|branches-ignore|paths|paths-ignore|types)$/.test(entry.key))
          pullRequest = { ...pullRequest, filtered: true };
        else pullRequest = { ...pullRequest, unparsed: true };
      }
      continue;
    }
    if (section !== 'jobs') continue;
    jobIndent ??= indent;
    if (indent === jobIndent) {
      job = {
        id: entry?.key ?? line.trim(),
        name: null,
        conditional: false,
        continueOnError: false,
        conditionalSteps: [],
        steps: [],
        stepIndent: null,
        key: null,
        unparsed: !entry,
      };
      if (entry && entry.value !== '') job.unparsed = true;
      jobs.push(job);
      keyIndent = null;
      continue;
    }
    if (!job || indent < jobIndent) continue;
    keyIndent ??= indent;
    if (indent > keyIndent) {
      // Inside a job: steps (`- if: ...`, `  continue-on-error: ...`) and other nested values.
      if (/^ *- *\{/.test(line)) job.unparsed = true; // a flow-style step is not read, so not trusted
      if (job.key === 'steps') readStep(job, line);
      const nested = mappingLine(line.replace(/^( *)- /, '$1  '));
      if (nested?.key === 'continue-on-error') job.continueOnError = true;
      if (nested?.key === 'if' && !STEP_CONDITIONS_THAT_CANNOT_SKIP.has(nested.value))
        job.conditionalSteps.push(nested.value);
      continue;
    }
    if (indent !== keyIndent) continue;
    if (!entry || !JOB_KEYS.has(entry.key)) {
      job.unparsed = true;
      continue;
    }
    job.key = entry.key;
    if (entry.key === 'name') job.name = entry.value === '' ? null : entry.value;
    if (entry.key === 'if') job.conditional = true;
    if (entry.key === 'continue-on-error') job.continueOnError = true;
  }
  return { pullRequest, jobs };
}

/**
 * Adds one line under `steps:` to the job's steps: a `- ` item at the steps' indentation starts a
 * step; its keys, `if:`, `uses:` and `run:` command (including a `|` or `>` block) are recorded.
 */
function readStep(job, line) {
  const item = /^( *)- /.exec(line);
  if (item && (job.stepIndent ?? item[1].length) === item[1].length) {
    job.stepIndent = item[1].length;
    job.steps.push({ condition: null, run: null, uses: null, keys: [], runIndent: null });
  }
  const step = job.steps.at(-1);
  if (!step) return;
  const plain = line.replace(/^( *)- /, '$1  ');
  const indent = /^ */.exec(plain)[0].length;
  if (step.runIndent !== null && indent > step.runIndent) {
    step.run += `\n${plain.trim()}`;
    return;
  }
  step.runIndent = null;
  if (indent !== job.stepIndent + 2) return;
  const entry = mappingLine(plain);
  if (!entry) return;
  step.keys.push(entry.key);
  if (entry.key === 'if') step.condition = entry.value;
  if (entry.key === 'uses') step.uses = entry.value;
  if (entry.key === 'run') {
    step.run = entry.value;
    step.runIndent = indent;
  }
}

/** Job display names (`name:` directly under a job) in a workflow file. */
export function jobNames(text) {
  return parseWorkflow(text)
    .jobs.map((job) => job.name)
    .filter((name) => name !== null);
}

/** Problems that would let a required check be skipped, renamed or never run. */
export function checkWorkflows(workflows) {
  const problems = [];
  for (const { file, text } of workflows) {
    const { pullRequest, jobs } = parseWorkflow(text);
    for (const job of jobs) {
      if (job.unparsed) {
        problems.push(`${file}: job "${job.id}" could not be read; use plain block mappings`);
        continue;
      }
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
        problems.push(
          `${file}: the pull_request trigger could not be read; use the plain block form`,
        );
      if (job.conditional)
        problems.push(
          `${file}: required job "${job.name}" has a job-level if: (a skipped required check counts as passing)`,
        );
      if (job.continueOnError)
        problems.push(
          `${file}: required job "${job.name}" uses continue-on-error (a failing step would leave the check green)`,
        );
      for (const step of job.steps) {
        const reason = step.condition === null ? null : notDiagnostic(step);
        if (reason !== null)
          problems.push(
            `${file}: required job "${job.name}" has an if: ${step.condition} step that is not diagnostics-only (${reason}); a build, scan or test step guarded like this is skipped while the job is green`,
          );
      }
      for (const condition of job.conditionalSteps)
        problems.push(
          `${file}: required job "${job.name}" has a step with if: ${condition} (only failure() or always() are allowed: a skipped step leaves the check green)`,
        );
    }
  }
  return problems;
}

export function checkRuleset(ruleset, availableJobs) {
  const problems = [];
  const rule = (type) => ruleset.rules?.find((r) => r.type === type);
  const TOP_LEVEL = ['name', 'target', 'enforcement', 'bypass_actors', 'conditions', 'rules'];
  for (const key of Object.keys(ruleset)) {
    if (!TOP_LEVEL.includes(key)) problems.push(`unsupported top-level property "${key}"`);
  }
  if (typeof ruleset.name !== 'string' || ruleset.name === '') problems.push('name is required');
  if (ruleset.enforcement !== 'active') problems.push('enforcement must be "active"');
  if (ruleset.target !== 'branch') problems.push('target must be "branch"');
  if (JSON.stringify(ruleset.conditions?.ref_name?.include) !== '["refs/heads/main"]')
    problems.push('the ruleset must target exactly refs/heads/main');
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
      pr.required_approving_review_count < 0 ||
      pr.required_approving_review_count > 10
    )
      problems.push('pull_request.required_approving_review_count must be an integer from 0 to 10');
    for (const flag of ['require_code_owner_review', 'require_last_push_approval']) {
      if (typeof pr[flag] !== 'boolean') problems.push(`pull_request.${flag} must be a boolean`);
    }
    if (pr.dismiss_stale_reviews_on_push !== true)
      problems.push('pull_request.dismiss_stale_reviews_on_push must be true');
    if (pr.require_extra_approval_for_unattributed_changes !== true)
      problems.push('pull_request.require_extra_approval_for_unattributed_changes must be true');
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
    for (const required of REQUIRED_CHECKS) {
      if (!listed.includes(required))
        problems.push(`approved required check "${required}" is missing from the ruleset`);
    }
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
