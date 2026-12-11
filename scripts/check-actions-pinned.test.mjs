// Tests for the GitHub Actions pinning guard (OPS-03). Run: node --test scripts/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFile } from './check-actions-pinned.mjs';

const SHA = '11d5960a326750d5838078e36cf38b85af677262';
const WORKFLOW = '.github/workflows/ci.yml';

test('accepts actions pinned to a full commit SHA, with or without a version comment', () => {
  assert.deepEqual(checkFile(WORKFLOW, `      - uses: actions/checkout@${SHA} # v4.4.0`), []);
  assert.deepEqual(checkFile(WORKFLOW, `      - uses: actions/checkout@${SHA}`), []);
  assert.deepEqual(checkFile(WORKFLOW, `        uses: 'owner/repo/sub/path@${SHA}'`), []);
});

test('rejects tags, branches, short SHAs and missing refs', () => {
  assert.equal(checkFile(WORKFLOW, '      - uses: actions/checkout@v4').length, 1);
  assert.equal(checkFile(WORKFLOW, '      - uses: actions/checkout@v4.4.0').length, 1);
  assert.equal(checkFile(WORKFLOW, '      - uses: actions/checkout@main').length, 1);
  assert.equal(checkFile(WORKFLOW, '      - uses: actions/checkout@11d5960').length, 1);
  assert.equal(checkFile(WORKFLOW, '      - uses: actions/checkout').length, 1);
  assert.equal(
    checkFile(WORKFLOW, `      - uses: actions/checkout@${SHA.toUpperCase()}`).length,
    1,
  );
});

test('a version comment cannot hide a mutable ref', () => {
  assert.equal(checkFile(WORKFLOW, `      - uses: actions/checkout@v4 # ${SHA}`).length, 1);
});

test('rejects reusable workflows by tag', () => {
  assert.equal(
    checkFile(WORKFLOW, '    uses: owner/repo/.github/workflows/build.yml@v1').length,
    1,
  );
  assert.deepEqual(
    checkFile(WORKFLOW, `    uses: owner/repo/.github/workflows/build.yml@${SHA}`),
    [],
  );
});

test('allows local actions and requires digests for docker:// actions', () => {
  assert.deepEqual(checkFile(WORKFLOW, '      - uses: ./.github/actions/setup'), []);
  assert.equal(checkFile(WORKFLOW, '      - uses: docker://alpine:3.20').length, 1);
  assert.deepEqual(
    checkFile(WORKFLOW, `      - uses: docker://alpine:3.20@sha256:${'a'.repeat(64)}`),
    [],
  );
});

test('ignores comments and unrelated keys', () => {
  assert.deepEqual(checkFile(WORKFLOW, '      # - uses: actions/checkout@v4'), []);
  assert.deepEqual(checkFile(WORKFLOW, '      - run: echo "uses: actions/checkout@v4"'), []);
});

test('checks flow-style steps', () => {
  assert.equal(checkFile(WORKFLOW, '      - { uses: actions/checkout@v4 }').length, 1);
  assert.equal(
    checkFile(WORKFLOW, "      - { name: Checkout, uses: 'actions/checkout@main', with: {} }")
      .length,
    1,
  );
  assert.deepEqual(checkFile(WORKFLOW, `      - { uses: actions/checkout@${SHA} } # v4.4.0`), []);
  assert.deepEqual(checkFile(WORKFLOW, `      - { name: x, uses: actions/checkout@${SHA} }`), []);
});
