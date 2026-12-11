// Tests for the container image guard (OPS-01). Run: node --test scripts/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkFile } from './check-image-references.mjs';

const DIGEST = `@sha256:${'a'.repeat(64)}`;
const forbidden = ['orvencms', 'server'].join('/');

test('rejects the unowned registry namespace anywhere', () => {
  assert.equal(checkFile('README.md', `docker pull ${forbidden}:1.0`).length, 1);
  assert.equal(
    checkFile('compose.yml', `    image: \${ORVEN_IMAGE:-${forbidden}:latest}`).length,
    3,
  );
});

test('requires digests and rejects latest for compose and CI images', () => {
  assert.equal(checkFile('a.yml', '    image: postgres:16-alpine').length, 1);
  assert.equal(checkFile('a.yml', '        image: minio/minio:latest').length, 2);
  assert.deepEqual(checkFile('a.yml', `    image: postgres:16.16-alpine3.25${DIGEST}`), []);
  assert.deepEqual(checkFile('a.yml', `    image: 'postgres:16${DIGEST}'`), []);
});

test('allows the locally built server image only', () => {
  assert.deepEqual(checkFile('a.yml', '  image: ${ORVEN_IMAGE:-orven-server:local}'), []);
  assert.deepEqual(checkFile('a.yml', '  image: orven-server:dev'), []);
  assert.equal(checkFile('a.yml', '  image: ${ORVEN_IMAGE:-someone/else:1}').length, 1);
});

test('checks Dockerfile base images but not stages or build arguments', () => {
  const pinned = [
    `ARG NODE_IMAGE=node:22.23.5-alpine3.25${DIGEST}`,
    'FROM ${NODE_IMAGE} AS base',
    'FROM base AS deps',
    'FROM deps AS build',
  ].join('\n');
  assert.deepEqual(checkFile('infrastructure/docker/Dockerfile', pinned), []);
  assert.equal(checkFile('Dockerfile', 'FROM node:22-alpine AS base').length, 1);
  assert.equal(checkFile('Dockerfile', 'ARG NODE_IMAGE=node:22-alpine').length, 1);
  assert.equal(checkFile('Dockerfile', 'FROM --platform=linux/amd64 node:latest').length, 2);
});

test('ignores comments and non-image YAML keys', () => {
  assert.deepEqual(checkFile('a.yml', '  # image: postgres:16-alpine'), []);
  assert.deepEqual(checkFile('a.yml', '  hero_image: foo'), []);
});
