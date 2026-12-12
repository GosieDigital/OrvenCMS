# Repository settings (owner decisions D1 and D2)

Owner decisions D1 (branch protection and review policy) and D2 (GitHub security features) were
approved on 2026-12-12. This page is the exact procedure for applying them and checking that GitHub
actually applied them.

**Why the owner has to do this:** this repository's automation cannot apply the settings. The
Claude Code session that prepared them is refused by its GitHub proxy, which answers
every settings write with HTTP 403 ("not permitted through this proxy"). Refused calls:

- `PATCH repos/{repo}` (`security_and_analysis`)
- `PUT repos/{repo}/vulnerability-alerts`
- `POST repos/{repo}/rulesets`
- the Actions-permissions endpoints

Nothing on this page has been applied until the read-back in section 4 confirms it.

### Live state (read back on 2026-12-12, after the decisions)

**None of the D1 and D2 settings is active yet.** Until the read-back below shows otherwise, the
review and CI policy is followed as a manual process: every change goes through a pull request, the
Orven-PR-Reviewer approves the exact head commit, all four checks pass on that commit, and every
review thread is resolved before a squash merge. GitHub does not enforce any of it.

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

The reviewed source of the ruleset is [`.github/rulesets/main.json`](../../.github/rulesets/main.json).
`pnpm check:ruleset` (also run by CI) fails if the file loses one of the protections below, or if a
required check no longer names a workflow job. It reads every file in `.github/workflows/`, not only
`ci.yml`. It also fails if a workflow change could switch a required check off or leave it unable
to report:

- a required job with a job-level `if:`. GitHub counts a skipped required check as passing, so
  this could switch a gate off;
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
- the approval count is not a whole number of zero or more;
- approvals are required but approval of the most recent push is not;
- a required check is listed twice.

| Rule                   | Setting                                                                                                                                                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Target                 | Default branch (`main`)                                                                                                                                                                                                                               |
| Bypass list            | Empty: nobody, including administrators, can push directly                                                                                                                                                                                            |
| Restrict deletions     | On                                                                                                                                                                                                                                                    |
| Block force pushes     | On                                                                                                                                                                                                                                                    |
| Require linear history | On                                                                                                                                                                                                                                                    |
| Require a pull request | On; 0 required approvals (see section 1); dismiss stale approvals on push; all conversations resolved; squash only                                                                                                                                    |
| Required status checks | `Lint, typecheck, unit tests, build`, `Integration tests (PostgreSQL)`, `End-to-end tests (Playwright)`, `Docker image (build, smoke, scan)`, all from GitHub Actions (app id 15368, so another app cannot satisfy them); branches must be up to date |

The Docker job (D3) was added to the file by the pull request that introduced it. The
`required_status_checks` entry in the file is the authoritative list. If the ruleset was already
imported, update it (step 3) so GitHub requires the Docker check as well.

**Apply:**

1. Open GitHub → the repository → Settings → Rules → Rulesets → New ruleset → **Import a ruleset**.
2. Choose `.github/rulesets/main.json` from a checkout of `main`, review the imported rules, and
   click **Create**.
3. When the file changes later (for example the Docker check is added), edit the existing ruleset to
   match it, or delete it and import the file again. Do not keep two rulesets with different lists.

## 3. Repository and security settings (D1, D2)

Settings → General → Pull Requests:

- Allow squash merging: **on**. Allow merge commits: **off**. Allow rebase merging: **off**.
- Automatically delete head branches: **on**.

Settings → Code security (D2):

- Dependabot alerts: **enable**.
- Dependabot security updates: **enable**. This needs alerts enabled first. Security-update PRs go
  through the same review and CI as every other PR.
- Secret scanning: **enable**.
- Push protection: **enable**.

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
gh api repos/$R/rulesets --jq '.[] | {id, name, enforcement}'
gh api repos/$R/rules/branches/main --jq '[.[] | .type]'   # rules effective on main
gh api repos/$R/actions/permissions/workflow
```

Expected:

- `security_and_analysis.secret_scanning`, `secret_scanning_push_protection` and
  `dependabot_security_updates` are all `enabled`.
- `rules/branches/main` lists `deletion`, `non_fast_forward`, `required_linear_history`,
  `pull_request` and `required_status_checks`.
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
