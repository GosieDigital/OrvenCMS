// Supply-chain guard for GitHub Actions (OPS-03). Fails when a workflow or
// composite action under .github/ references a third-party action or reusable
// workflow by a mutable ref (tag or branch) instead of a full 40-character
// commit SHA. Local actions (`./path`) are allowed; `docker://` references
// must be pinned by a sha256 digest.
//
// Convention: keep the release the SHA belongs to as a trailing comment, e.g.
//   uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
// so that Dependabot (github-actions ecosystem) can propose updates.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const SHA = /^[0-9a-f]{40}$/;
const DOCKER_DIGEST = /@sha256:[0-9a-f]{64}$/;

export function checkFile(path, text) {
  const problems = [];
  text.split('\n').forEach((line, index) => {
    const at = `${path}:${String(index + 1)}`;
    const code = line.replace(/\s+#.*$/, '').trim();
    if (code.startsWith('#')) return;
    for (const reference of usesReferences(code)) {
      const problem = checkReference(reference);
      if (problem) problems.push(`${at}: ${problem}`);
    }
  });
  return problems;
}

// `uses:` in block style (`- uses: x` / `uses: x`) or inside a flow mapping
// (`- { uses: x, with: … }`). Anything else, such as `run: echo "uses: x"`, is
// not a step reference.
function usesReferences(code) {
  const block = /^(?:-\s*)?uses:\s*['"]?([^'"\s]+)['"]?$/.exec(code);
  if (block) return [block[1]];
  if (!/^(?:-\s*)?\{/.test(code)) return [];
  return [...code.matchAll(/[{,]\s*uses:\s*['"]?([^'"\s,}]+)/g)].map((m) => m[1]);
}

function checkReference(reference) {
  if (reference.startsWith('./')) return null;
  if (reference.startsWith('docker://')) {
    return DOCKER_DIGEST.test(reference) ? null : `"${reference}" is not pinned by a sha256 digest`;
  }
  const separator = reference.lastIndexOf('@');
  const ref = separator === -1 ? '' : reference.slice(separator + 1);
  return SHA.test(ref)
    ? null
    : `"${reference}" is not pinned to a full commit SHA (use owner/repo@<40-hex sha> # vX.Y.Z)`;
}

function main() {
  const files = execFileSync('git', ['ls-files', '-z', '.github'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => /\.ya?ml$/.test(file) && !/^\.github\/dependabot\.ya?ml$/.test(file));
  const problems = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(`${root}/${file}`, 'utf8');
    } catch {
      continue; // deleted in the working tree
    }
    problems.push(...checkFile(file, text));
  }
  if (problems.length > 0) {
    console.error(
      `GitHub Actions pinning check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
    process.exit(1);
  }
  console.log(`GitHub Actions references OK (${String(files.length)} files checked).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
