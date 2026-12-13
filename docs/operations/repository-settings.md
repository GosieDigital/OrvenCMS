# Repository settings (owner decisions D1 and D2)

Owner decisions D1 (branch protection and review policy) and D2 (GitHub security features) were
approved on 2026-12-12. This page is the exact procedure for applying them and checking that GitHub
actually applied them.

**Why the owner has to do this:** this repository's automation cannot apply the settings. The
Claude Code session that prepared them is refused by its GitHub proxy, which answers every
settings write with HTTP 403. The message names the proxy, so these calls never reached GitHub.
The refusal therefore says nothing about GitHub permissions, organization policy or the plan. (The
session's token reports `admin: true` on the repository.) Calls refused on 2026-12-12T13:49Z, with
the proxy's message:

| Call                                                                                | Proxy answer (HTTP 403)                                                  |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `PATCH repos/{repo}` (merge settings, `delete_branch_on_merge`)                     | "Repository settings writes are not permitted through this proxy"        |
| `PATCH repos/{repo}` (`security_and_analysis`)                                      | "Repository settings writes are not permitted through this proxy"        |
| `GET`/`PUT repos/{repo}/vulnerability-alerts` (Dependabot alerts)                   | "Access to this GitHub API path is not permitted through this proxy"     |
| `GET`/`PUT repos/{repo}/automated-security-fixes` (Dependabot security updates)     | "Access to this GitHub API path is not permitted through this proxy"     |
| `GET`/`PUT repos/{repo}/actions/permissions` and `.../actions/permissions/workflow` | "Access to this GitHub Actions path is not permitted through this proxy" |
| `POST repos/{repo}/rulesets` (refused earlier)                                      | settings write refused                                                   |

The automation does not try workarounds.

Nothing on this page has been applied until the read-back in section 4 confirms it.

### Live state (read back 2026-12-13T16:48Z, after the six-check ruleset)

Earlier reads, including the 23-point matrix, are in sections 15 to 18 of
`docs/audits/PHASE3_CONTINUATION.md`.

- **Active and verified:**
  - Ruleset `main protection` (id `29419613`, created 2026-12-13T16:43:47Z by the owner) is the
    only ruleset. It replaced `29368260` (now 404). It equals `.github/rulesets/main.json` on
    `main` (GitHub adds the empty defaults `required_reviewers: []` and
    `dismissal_restriction: {enabled: false}`, which the file leaves out): the six required checks
    of section 2 at `integration_id` 15368, `strict`,
    `require_extra_approval_for_unattributed_changes: true`, no bypass actors. `main` reports
    `protected: true`, and every rule on `main` comes from this ruleset.
  - Merge settings (owner change): merge commits off, rebase merging off, squash merging on, head
    branches deleted after merge.
  - Dependabot security updates (owner change): `security_and_analysis.dependabot_security_updates`
    is `enabled`.
- **Still `disabled`:** secret scanning, push protection, non-provider patterns and validity checks.
- **Not readable from the automation:** Dependabot alerts (`vulnerability-alerts`) and the Actions
  workflow permissions (proxy 403 above).

The Orven-PR-Reviewer approval of the exact head commit stays a process rule. GitHub does not
enforce it, because the ruleset requires 0 approvals.

### Live state before the import (read back on 2026-12-12, after the decisions)

At that point none of the D1 and D2 settings was active.

| Read-back                                       | Result on 2026-12-12                                         |
| ----------------------------------------------- | ------------------------------------------------------------ |
| `GET repos/{repo}/rulesets`                     | `[]` (no ruleset)                                            |
| `GET repos/{repo}/rules/branches/main`          | `[]` (no rule applies to `main`)                             |
| `GET repos/{repo}/branches/main` → `protected`  | `false`                                                      |
| `security_and_analysis` (all five entries)      | `disabled`                                                   |
| `allow_merge_commit` / `allow_rebase_merge`     | `true` / `true` (D1 wants both off)                          |
| `allow_squash_merge` / `delete_branch_on_merge` | `true` / `false` (D1 wants both on)                          |
| `GET repos/{repo}/vulnerability-alerts`         | not readable through the proxy (HTTP 403), so status unknown |
| `GET repos/{repo}/actions/permissions/workflow` | not readable through the proxy (HTTP 403)                    |
| Visibility                                      | public                                                       |

The session's token reports `admin: true` on the repository. The refusal comes from the session's
proxy, not from GitHub permissions, so the automation cannot apply the settings by any route. It
does not try workarounds.

**Eligibility:** the repository is public, so secret scanning, push protection, Dependabot alerts
and Dependabot security updates are available without GitHub Advanced Security. Changing them needs
admin rights on the repository (the owner has them).

**Owner action (one sitting, about ten minutes):**

1. Import the ruleset (section 2).
2. Change the merge settings and turn on the four D2 features (section 3).
3. Run the read-back (section 4), and send the output so it can be recorded in
   `docs/audits/PHASE3_CONTINUATION.md`.

## 1. Review policy (D1)

- **Who maintains:** the git history (`git log --format=%an`) shows a single human author. The
  repository's collaborator list is not readable from the automation.
- **Approval count:** with one human maintainer, D1 sets **0 required GitHub approvals** as the
  interim configuration. The independent AI review (Orven-PR-Reviewer) remains a mandatory process
  gate. It is not a GitHub approval, and nothing presents it as one.
- **When a second human maintainer joins:** raise `required_approving_review_count` to `1` in
  `.github/rulesets/main.json` (through a pull request), re-import, and also turn on "Require
  approval of the most recent reviewable push".

## 2. Branch ruleset (D1)

**Purpose:** protect `main` so that every change arrives through a reviewed, green pull request.
Nobody can push to `main` directly, rewrite its history, or delete it.

**File:** [`.github/rulesets/main.json`](../../.github/rulesets/main.json). It is a repository
ruleset (Settings → Rules → Rulesets), not classic branch protection. It is plain JSON in the shape
of the REST body of "Create a repository ruleset": no `id`, `source` or `node_id`, no bypass actors,
and no user or team IDs.

`pnpm check:ruleset` (also run by CI) fails if the file loses one of the protections below, or if a
required check no longer names a workflow job. It reads every file in `.github/workflows/`, not only
`ci.yml`. It also fails if a workflow change could switch a required check off or leave it unable
to report:

- a required job with a job-level `if:`. GitHub counts a skipped required check as passing, so
  this could switch a gate off;
- a required job with `continue-on-error` (on the job or a step), or a step whose `if:` is
  anything but `failure()` or `always()`. Either could leave the check green with a test step
  skipped or its failure swallowed;
- a `failure()` or `always()` step in a required job that is not diagnostics-only. Those
  conditions are for collecting evidence: on a build, scan or test step, `if: failure()` skips it
  whenever the job is green so far, and the check passes without it. Such a step may only use
  `actions/upload-artifact` pinned by commit, or `run:` commands from a fixed list (`cat`, `tail`,
  `head`, `echo`, `printf`, `ls`, `df`, `du`, `docker logs`, `docker ps`, `docker inspect`) with no
  command substitution and no `${{ }}` expressions (GitHub pastes those into the script before it
  runs), and may not set `shell:` or `env:`. Every command counts, including after `&`. Anything
  else, a new action or command included, is reported until the list is changed in a reviewed
  pull request. A flow-style step (`- { run: ... }`) is not read and is reported too;
- a required job whose workflow does not run on `pull_request`, or runs on it only with `branches`,
  `paths` or `types` filters. Such a check never reports on some pull requests, so they wait for it
  forever ("Expected") instead of merging;
- a job without an explicit `name:`, because a rename of the job id would change its check name;
- a workflow form the line-based reader does not understand: quoted or spaced keys are read as
  YAML reads them, a job key that GitHub does not define (for example an escaped or tagged
  spelling of `if`) is reported, and so are flow mappings, merge keys (`<<`) and complex keys
  (`?`).

On the ruleset side, it fails if:

- stale approvals are no longer dismissed on push;
- the approval count is not a whole number from 0 to 10;
- approvals are required but approval of the most recent push is not;
- a required check is listed twice;
- `require_extra_approval_for_unattributed_changes` is not `true`;
- the target is anything other than exactly `refs/heads/main`, or `exclude` is not empty;
- a required `pull_request` parameter is missing, or the file has a top-level property that the
  GitHub ruleset API does not accept (such as an exported `id`).

| Rule (JSON `type`)                       | Setting in the file                                                                                                                                                                                                                                                                |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Target (`conditions.ref_name`)           | `include: ["refs/heads/main"]`, `exclude: []`: only the `main` branch                                                                                                                                                                                                              |
| Enforcement                              | `active` (not `evaluate`, which needs GitHub Enterprise, and not `disabled`)                                                                                                                                                                                                       |
| Bypass list (`bypass_actors`)            | Empty: nobody, administrators included, can bypass a rule. The AI reviewer is not and cannot be a bypass actor                                                                                                                                                                     |
| Restrict deletions (`deletion`)          | On: `main` cannot be deleted                                                                                                                                                                                                                                                       |
| Block force pushes (`non_fast_forward`)  | On: history on `main` cannot be rewritten                                                                                                                                                                                                                                          |
| Require linear history                   | On (matches squash-only merges)                                                                                                                                                                                                                                                    |
| Require a pull request                   | On: changes reach `main` only through a pull request, so direct pushes are refused. 0 required approvals (section 1). Stale approvals are dismissed on push, all review conversations must be resolved, and merges are squash only. Code-owner review is off (no CODEOWNERS file)  |
| Extra approval for Copilot pull requests | `require_extra_approval_for_unattributed_changes: true`: when Copilot opens a pull request without a human collaborator, one more approving review is required, but only if a non-zero approval count is required. With 0 approvals it has no effect today. Kept by owner decision |
| Require status checks                    | The six checks below, each bound to GitHub Actions (`integration_id` 15368), so a check with the same name from another app does not count. The branch must be up to date with `main` (`strict`), and checks are also required when the branch is created                          |

**Required status checks** are the exact check-run names that GitHub reports for these jobs; they
were read from the check runs on `main`:

| Context                                   | Workflow file                  | Job                                |
| ----------------------------------------- | ------------------------------ | ---------------------------------- |
| `Lint, typecheck, unit tests, build`      | `.github/workflows/ci.yml`     | `quality`                          |
| `Integration tests (PostgreSQL)`          | `.github/workflows/ci.yml`     | `integration`                      |
| `End-to-end tests (Playwright)`           | `.github/workflows/ci.yml`     | `e2e`                              |
| `Docker image (build, smoke, scan)`       | `.github/workflows/docker.yml` | `image`                            |
| `TanStack Start example (demo mode)`      | `.github/workflows/ci.yml`     | `example-tanstack-start`           |
| `TanStack Start example (connected mode)` | `.github/workflows/ci.yml`     | `example-tanstack-start-connected` |

The two TanStack Start example jobs were added to the file by the pull request that put the
showcase's demo and connected suites in CI. The owner decided (Phase 3A.3) that all six are
required: `REQUIRED_CHECKS` in `scripts/check-ruleset.mjs` lists them, and `pnpm check:ruleset`
fails if one is dropped from the file, even together with its job. An imported ruleset must be
updated (section "Import") so GitHub requires them too.

Both TanStack jobs run the React and the Redact suites. The connected job sets
`ORVEN_E2E_STRICT=true`, so a test whose prerequisite is missing (the viewer account, the second
organization from the `platform:create-organization` grant, the live-suite variables) fails
instead of skipping: a skipped test reports green, and a required check must not pass with its
tests unrun. In CI the connected Playwright config refuses to start without that flag. Local runs
keep skipping. `examples/tanstack-start/scripts/test-prerequisites.test.ts` pins all of this,
including the two jobs' steps in `ci.yml`.

**Not added on purpose:** "Restrict updates" (`update`) lets only bypass actors push to `main`.
With no bypass actors, it would most likely block pull request merges as well. The pull request
rule already refuses direct pushes.

**What GitHub cannot enforce here:**

- **The Orven-PR-Reviewer approval.** The AI reviewer has no GitHub identity, so its APPROVE is not
  a GitHub approval and can never count toward `required_approving_review_count`. Its approval on
  the exact final commit stays a mandatory project process rule, checked by the maintainer before
  merging.
- **The human-approval rule for a second maintainer.** It is not automatic: someone has to change
  the count in the file (section 1).
- **Ruleset edits by admins.** The bypass list is empty, but repository admins and organization
  owners can still edit or disable the ruleset in Settings.

**Import (owner action; the automation cannot write settings):**

Use this only when no ruleset exists. **Import a ruleset** always creates a new ruleset; to apply
a changed file to the existing one, see "When the file changes" below.

1. Open the OrvenCMS GitHub repository (`GosieDigital/OrvenCMS`).
2. Go to Settings → Rules → Rulesets.
3. Open the **New ruleset** dropdown and select **Import a ruleset**.
4. Upload `.github/rulesets/main.json` from a checkout of `main`.
5. Review the imported rules and click **Create**. The file sets enforcement to `active`. If the
   ruleset page still shows "Disabled" or "Evaluate", set **Enforcement status** to **Active** and
   save.
6. Check that the target shows exactly the branch `main`, and that the bypass list is empty.
7. Check that all six required checks are listed with the GitHub Actions source.
8. Run the read-back in section 4. The ruleset counts as active only when that read-back shows it.

**When the file changes** (after the change is merged to `main`), update the existing ruleset in
place, from a checkout of `main`:

```bash
id=$(gh api repos/GosieDigital/OrvenCMS/rulesets --jq '.[] | select(.name == "main protection") | .id')
gh api -X PUT "repos/GosieDigital/OrvenCMS/rulesets/$id" --input .github/rulesets/main.json
```

Or edit the ruleset in Settings to match the file, or delete it and import the file again (which
gives it a new id). Then run the read-back in section 4. Do not keep two rulesets with different
lists.

**Order for the two TanStack Start checks (done).** The jobs reached `main` with #29, and the
owner added both checks to the live ruleset on 2026-12-13, after #47. The rule that applied: add
them right after the merge that adds the jobs, not before. The pull request that
adds the jobs does report them, because `pull_request` workflows run from its own merge ref. Every
other open pull request whose branch lacks the jobs would never report them, and GitHub would block
it until it merges `main`. Removing a check from the live ruleset to get a merge through is
weakening it; do not. All six jobs run on every `pull_request` without `paths` filters or
job-level `if:`, so each reports on every pull request once it is on `main`. Branches cut before
that merge report only four; `strict` already makes them merge `main` first, which brings the
jobs in.

## 3. Repository and security settings (D1, D2)

These are repository settings, not part of any file in the repository. The tables are the approved
target; section 4 reads back the live values.

Settings → General → Pull Requests (D1):

| Setting                            | API field                | Target  |
| ---------------------------------- | ------------------------ | ------- |
| Allow merge commits                | `allow_merge_commit`     | `false` |
| Allow rebase merging               | `allow_rebase_merge`     | `false` |
| Allow squash merging               | `allow_squash_merge`     | `true`  |
| Automatically delete head branches | `delete_branch_on_merge` | `true`  |

Settings → Code security (D2):

| Setting                                | Where it is read                                                                     | Target    |
| -------------------------------------- | ------------------------------------------------------------------------------------ | --------- |
| Secret scanning                        | `security_and_analysis.secret_scanning`                                              | `enabled` |
| Push protection                        | `security_and_analysis.secret_scanning_push_protection`                              | `enabled` |
| Secret scanning, non-provider patterns | `security_and_analysis.secret_scanning_non_provider_patterns`                        | `enabled` |
| Secret scanning, validity checks       | `security_and_analysis.secret_scanning_validity_checks`                              | `enabled` |
| Dependabot alerts                      | `GET repos/{repo}/vulnerability-alerts` (204 on, 404 off)                            | on        |
| Dependabot security updates            | `security_and_analysis.dependabot_security_updates` (and `automated-security-fixes`) | `enabled` |

- Dependabot alerts and Dependabot security updates are separate settings. Turn on alerts first.
  Security-update pull requests go through the same review and CI as every other pull request.
- **Plan eligibility is not verified.** GitHub documents secret scanning as free for public
  repositories. The documentation that was read does not say whether non-provider patterns and
  validity checks are available on this organization's plan without GitHub Secret Protection. If
  the Settings page shows either toggle as unavailable or asks for a license, record that here as
  "unavailable due to plan". Do not count it as enabled.

Settings → Actions → General:

- Workflow permissions: **Read repository contents and packages permissions**. The workflow already
  declares `permissions: contents: read`; the repository default is a second barrier.
- Allow GitHub Actions to create and approve pull requests: **off**.

## 4. Read-back (evidence that the settings are applied)

Run these with any token that can read the repository's administration settings. Record the output
in `docs/audits/PHASE3_CONTINUATION.md`.

```bash
R=GosieDigital/OrvenCMS
gh api repos/$R --jq '{allow_squash_merge, allow_merge_commit, allow_rebase_merge, delete_branch_on_merge, security_and_analysis}'
gh api repos/$R/vulnerability-alerts -i | head -1          # 204 = alerts enabled, 404 = disabled
gh api repos/$R/automated-security-fixes                   # {"enabled": true, ...}
gh api repos/$R/rulesets --jq '.[] | {id, name, enforcement}'
gh api repos/$R/rules/branches/main --jq '[.[] | .type]'   # rules effective on main
ID=$(gh api repos/$R/rulesets --jq '.[] | select(.name == "main protection") | .id')
gh api repos/$R/rulesets/$ID --jq '{enforcement, conditions, bypass_actors, checks: [.rules[] | select(.type == "required_status_checks") | .parameters.required_status_checks[].context]}'
gh api repos/$R/actions/permissions/workflow
```

Expected:

- `allow_merge_commit` and `allow_rebase_merge` are `false`; `allow_squash_merge` and
  `delete_branch_on_merge` are `true`.
- All five `security_and_analysis` entries are `enabled` (or recorded as unavailable due to plan).
- `vulnerability-alerts` answers 204, and `automated-security-fixes` answers `"enabled": true`.
- `rulesets` lists `main protection` with enforcement `active`.
- `rules/branches/main` lists `deletion`, `non_fast_forward`, `required_linear_history`,
  `pull_request` and `required_status_checks`.
- The ruleset's details (the `rulesets/$ID` command above) show the target `refs/heads/main`, no bypass actors,
  and exactly the six contexts of section 2.
- `default_workflow_permissions` is `read` and `can_approve_pull_request_reviews` is `false`.

**Functional checks:**

- `git push origin HEAD:main` from a clean clone is rejected.
- A pull request with a failing or missing required check cannot be merged.

## 5. Container registry namespaces (D4, owner action)

D4 asks to reserve the `orvencms` namespace without publishing images:

- **Docker Hub:** create the organization `orvencms` (Docker Hub → Organizations → Create). Leave it
  empty.
- **GitHub Container Registry:** packages live under the owning account (`ghcr.io/gosiedigital/…`).
  There is no separate `orvencms` namespace to reserve unless a GitHub organization named `orvencms`
  is created, which is optional.

Neither step can be done by the automation (it needs the account owner's login). Record the result
here when done.
