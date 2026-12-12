// Supply-chain guard for container images (OPS-01, ADR 0016). Fails when a
// tracked file:
//   1. references the `orvencms/server` image (a Docker Hub namespace this
//      project does not own; no official image is published anywhere), or
//   2. uses a container image (compose `image:`, CI service `image:`, workflow
//      environment variables named `*_IMAGE`, Dockerfile `FROM`/`ARG *_IMAGE=`
//      and the `# syntax=` frontend directive) that is not pinned by a sha256
//      digest, or that uses the `latest` tag.
//
// Locally built tags (e.g. `orven-server:local` with `pull_policy: build`) and
// build-stage names are allowed. Historical records in docs/audits and the
// dated Docker validation report are excluded: they describe what was true
// when they were written.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const EXCLUDED = [
  /^docs\/audits\//,
  /^docs\/development\/docker-validation-report\.md$/,
  /^scripts\/check-image-references\.(mjs|test\.mjs)$/,
  /^pnpm-lock\.yaml$/,
];

/** Images that are built locally and never pulled. */
const LOCAL_IMAGES = [/^orven-server:[\w.-]+$/];

const FORBIDDEN_NAMESPACE = /orvencms\/server/i;
const DIGEST = /@sha256:[0-9a-f]{64}$/;

export function checkFile(path, text) {
  const problems = [];
  const lines = text.split('\n');
  const isDockerfile = /(^|\/)Dockerfile[^/]*$/.test(path);
  const isYaml = /\.ya?ml$/.test(path);
  const stages = new Set();
  lines.forEach((line, index) => {
    const at = `${path}:${String(index + 1)}`;
    if (FORBIDDEN_NAMESPACE.test(line)) {
      problems.push(
        `${at}: references "orvencms/server", a registry namespace this project does not own; build the image locally (see docs/guides/docker-deployment.md)`,
      );
    }
    let image;
    // The BuildKit frontend is an image too, pulled before the build starts.
    const syntax = isDockerfile && index === 0 ? /^#\s*syntax\s*=\s*(\S+)\s*$/i.exec(line) : null;
    if (syntax) image = syntax[1];
    const code = line.replace(/\s+#.*$/, '').trim();
    if (code.startsWith('#') && image === undefined) return;
    if (isYaml) {
      const match = /^-?\s*(?:image|[A-Z][A-Z0-9_]*_IMAGE):\s*['"]?([^'"\s]+)['"]?$/.exec(code);
      if (match) image = match[1];
    }
    if (isDockerfile) {
      const arg = /^ARG\s+\w*IMAGE\w*=(\S+)$/i.exec(code);
      if (arg) image = arg[1];
      const from = /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?$/i.exec(code);
      if (from) {
        if (from[2]) stages.add(from[2].toLowerCase());
        const reference = from[1];
        // Build arguments and earlier stages are checked where they are defined.
        if (!reference.startsWith('$') && !stages.has(reference.toLowerCase())) image = reference;
      }
    }
    if (image === undefined) return;
    // `${VAR:-default}`: the default is what runs when the variable is unset.
    const fallback = /^\$\{\w+:?-(.+)\}$/.exec(image);
    if (fallback?.[1] !== undefined) image = fallback[1];
    if (LOCAL_IMAGES.some((pattern) => pattern.test(image))) return;
    if (/:latest(@|$)/.test(image)) {
      problems.push(`${at}: image "${image}" uses the mutable "latest" tag`);
    }
    if (!DIGEST.test(image)) {
      problems.push(`${at}: image "${image}" is not pinned by a sha256 digest`);
    }
  });
  return problems;
}

function main() {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => file !== '' && !EXCLUDED.some((pattern) => pattern.test(file)));
  const problems = [];
  for (const file of files) {
    let text;
    try {
      text = readFileSync(`${root}/${file}`, 'utf8');
    } catch {
      continue; // deleted in the working tree
    }
    if (text.includes('\0')) continue; // binary
    problems.push(...checkFile(file, text));
  }
  if (problems.length > 0) {
    console.error(`Container image check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  console.log(`Container image references OK (${String(files.length)} files checked).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
