import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { EXCEPTIONS_FILE, toTrivyIgnore, validate } from './check-image-exceptions.mjs';

const NOW = new Date('2026-12-12T10:00:00Z');
const entry = (overrides = {}) => ({
  id: 'CVE-2026-102276',
  purl: 'pkg:npm/brace-expansion@2.0.2',
  image: 'orven-server',
  reason: 'Not reachable: only the npm CLI uses it, and npm is not in the runtime image',
  owner: 'maintainer',
  expires: '2027-01-31',
  ...overrides,
});
const doc = (...exceptions) => ({ exceptions });

test('the committed exception file is valid', () => {
  const committed = JSON.parse(
    readFileSync(new URL(`../${EXCEPTIONS_FILE}`, import.meta.url), 'utf8'),
  );
  assert.deepEqual(validate(committed), []);
});

test('accepts a complete, current entry', () => {
  assert.deepEqual(validate(doc(entry()), NOW), []);
  assert.deepEqual(validate(doc(entry({ expires: '2026-12-12' })), NOW), []); // last valid day
});

test('fails on expiry, missing fields, open-ended or malformed entries', () => {
  const cases = [
    [entry({ expires: '2026-12-11' }), /expired on 2026-12-11/],
    [entry({ expires: '2027-12-31' }), /more than 180 days/],
    [entry({ expires: '2027-02-30' }), /must be a date/],
    [entry({ owner: '' }), /"owner" is required/],
    [entry({ reason: '   ' }), /"reason" is required/],
    [{ ...entry(), expires: undefined }, /"expires" is required/],
    [entry({ id: 'NOT-AN-ID' }), /CVE or GHSA/],
    [entry({ purl: 'brace-expansion' }), /package URL/],
    [entry({ purl: 'pkg:' }), /package URL/],
    [entry({ purl: 'pkg:npm/brace-expansion' }), /versioned package URL/],
    [entry({ purl: 'pkg:npm/brace-expansion@' }), /versioned package URL/],
    [{ ...entry(), permanent: true }, /unknown field/],
  ];
  for (const [value, expected] of cases) {
    assert.match(validate(doc(value), NOW).join('\n'), expected);
  }
  assert.match(validate(doc(entry(), entry()), NOW).join('\n'), /duplicate/);
  assert.match(validate({}, NOW).join('\n'), /must be an array/);
});

test('generates a purl-scoped Trivy ignore file with Trivy expiry', () => {
  assert.equal(toTrivyIgnore(doc()), 'vulnerabilities: []\n');
  const yaml = toTrivyIgnore(doc(entry()));
  assert.match(yaml, /- id: "CVE-2026-102276"/);
  assert.match(yaml, /purls:\n {6}- "pkg:npm\/brace-expansion@2.0.2"/);
  assert.match(yaml, /expired_at: 2027-01-31/);
  assert.match(yaml, /owner: maintainer/);
});
