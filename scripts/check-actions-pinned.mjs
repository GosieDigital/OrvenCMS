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
    const match = /^(?:-\s*)?uses:\s*['"]?([^'"\s]+)['"]?$/.exec(code);
    if (!match) return;
    const reference = match[1];
    if (reference.startsWith('./')) return;
    if (reference.startsWith('docker://')) {
      if (!DOCKER_DIGEST.test(reference)) {
        problems.push(`${at}: "${reference}" is not pinned by a sha256 digest`);
      }
      return;
    }
    const separator = reference.lastIndexOf('@');
    const ref = separator === -1 ? '' : reference.slice(separator + 1);
    if (!SHA.test(ref)) {
      problems.push(
        `${at}: "${reference}" is not pinned to a full commit SHA (use owner/repo@<40-hex sha> # vX.Y.Z)`,
      );
    }
  });
  return problems;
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
