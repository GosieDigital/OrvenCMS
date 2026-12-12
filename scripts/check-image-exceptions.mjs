// Validates the accepted image vulnerabilities (owner decision D15) and turns
// them into a Trivy ignore file for the Docker CI job.
//
//   node scripts/check-image-exceptions.mjs                       # validate only
//   node scripts/check-image-exceptions.mjs --trivyignore out.yaml # validate and write
//
// Rules: every entry names the vulnerability (`id`), the affected package
// (`purl`, so the same id elsewhere is not hidden), the `image`, a `reason`,
// a responsible `owner` and an `expires` date at most MAX_DAYS ahead. An expired,
// incomplete, duplicate or open-ended entry fails, so CI fails when an
// exception runs out (Trivy additionally ignores entries past `expired_at`).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const EXCEPTIONS_FILE = 'infrastructure/docker/image-exceptions.json';
export const MAX_DAYS = 180;
const FIELDS = ['id', 'purl', 'image', 'reason', 'owner', 'expires'];
const ID = /^(CVE-\d{4}-\d{4,}|GHSA(-[23456789cfghjmpqrvwx]{4}){3})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Today as a UTC calendar date (YYYY-MM-DD). */
export const today = (now = new Date()) => now.toISOString().slice(0, 10);

export function validate(document, now = new Date()) {
  const problems = [];
  const entries = document?.exceptions;
  if (!Array.isArray(entries)) return ['"exceptions" must be an array'];
  const seen = new Set();
  const current = today(now);
  const latest = today(new Date(Date.parse(`${current}T00:00:00Z`) + MAX_DAYS * DAY_MS));
  entries.forEach((entry, index) => {
    const at = `exceptions[${String(index)}]${typeof entry?.id === 'string' ? ` (${entry.id})` : ''}`;
    for (const field of FIELDS) {
      if (typeof entry?.[field] !== 'string' || entry[field].trim() === '')
        problems.push(`${at}: "${field}" is required`);
    }
    const extra = Object.keys(entry ?? {}).filter((key) => !FIELDS.includes(key));
    if (extra.length > 0) problems.push(`${at}: unknown field(s) ${extra.join(', ')}`);
    if (typeof entry?.id === 'string' && !ID.test(entry.id))
      problems.push(`${at}: "id" must be a CVE or GHSA identifier`);
    // type/name@version: an exception names one package version, never every version.
    if (
      typeof entry?.purl === 'string' &&
      !/^pkg:[a-z][a-z0-9.+-]*\/[^@\s]+@[^@\s]+$/.test(entry.purl)
    )
      problems.push(`${at}: "purl" must be a versioned package URL (pkg:type/name@version)`);
    if (typeof entry?.expires === 'string') {
      const valid =
        /^\d{4}-\d{2}-\d{2}$/.test(entry.expires) &&
        today(new Date(`${entry.expires}T00:00:00Z`)) === entry.expires;
      if (!valid) problems.push(`${at}: "expires" must be a date (YYYY-MM-DD)`);
      else if (entry.expires < current)
        problems.push(`${at}: expired on ${entry.expires}; fix the finding or renew after review`);
      else if (entry.expires > latest)
        problems.push(
          `${at}: "expires" is more than ${String(MAX_DAYS)} days ahead (max ${latest})`,
        );
    }
    const key = `${String(entry?.id)} ${String(entry?.purl)}`;
    if (seen.has(key)) problems.push(`${at}: duplicate of an earlier entry`);
    seen.add(key);
  });
  return problems;
}

/** Trivy's YAML ignore format, scoped by purl, with Trivy's own expiry. */
export function toTrivyIgnore(document) {
  const quote = (value) => JSON.stringify(value);
  const lines = ['# Generated from infrastructure/docker/image-exceptions.json. Do not edit.'];
  if (document.exceptions.length === 0) return 'vulnerabilities: []\n';
  lines.push('vulnerabilities:');
  for (const entry of document.exceptions) {
    lines.push(`  - id: ${quote(entry.id)}`);
    lines.push('    purls:', `      - ${quote(entry.purl)}`);
    lines.push(
      `    statement: ${quote(`${entry.reason} (owner: ${entry.owner}; image: ${entry.image})`)}`,
    );
    lines.push(`    expired_at: ${entry.expires}`);
  }
  return `${lines.join('\n')}\n`;
}

function main() {
  const document = JSON.parse(readFileSync(`${root}/${EXCEPTIONS_FILE}`, 'utf8'));
  const problems = validate(document);
  if (problems.length > 0) {
    console.error(`Image exception check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
  const output = process.argv.indexOf('--trivyignore');
  if (output !== -1) {
    const path = process.argv[output + 1];
    if (!path) throw new Error('--trivyignore needs a path');
    writeFileSync(path, toTrivyIgnore(document));
  }
  console.log(`Image exceptions OK (${String(document.exceptions.length)} active).`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
