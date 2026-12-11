// Enforces the package architecture documented in docs/architecture/decisions/0003-package-boundaries.md:
//   1. every workspace package follows the naming/manifest conventions,
//   2. internal dependencies use the workspace protocol,
//   3. library packages only depend on the packages allowed below (dependency direction),
//   4. libraries never depend on apps or test packages,
//   5. the workspace dependency graph has no cycles.
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Allowed internal dependencies per library package (dependencies + devDependencies).
 * Keep in sync with docs/architecture/decisions/0013-package-graph-phase-2.md.
 */
const ALLOWED = {
  '@orven/config': [],
  '@orven/logger': [],
  '@orven/core': ['@orven/logger'],
  '@orven/permissions': ['@orven/core'],
  '@orven/auth': ['@orven/core'],
  '@orven/content': ['@orven/core', '@orven/permissions'],
  '@orven/storage': ['@orven/core'],
  '@orven/plugins': ['@orven/core', '@orven/content', '@orven/logger'],
  '@orven/gastronomy': ['@orven/core', '@orven/content', '@orven/permissions', '@orven/logger'],
  '@orven/accounts': ['@orven/core', '@orven/auth', '@orven/permissions', '@orven/gastronomy'],
  '@orven/database': [
    '@orven/core',
    '@orven/auth',
    '@orven/permissions',
    '@orven/content',
    '@orven/gastronomy',
    '@orven/accounts',
  ],
  '@orven/api': [
    '@orven/core',
    '@orven/logger',
    '@orven/auth',
    '@orven/permissions',
    '@orven/content',
    '@orven/gastronomy',
    '@orven/accounts',
  ],
  '@orven/sdk': ['@orven/gastronomy', '@orven/content'],
  '@orven/testing': ['@orven/auth', '@orven/gastronomy', '@orven/storage'],
};
const TOOLING = new Set(['@orven/config']);

const root = new URL('..', import.meta.url).pathname;
const groups = ['packages', 'apps', 'tests'];
const packages = new Map();

for (const group of groups) {
  for (const entry of await readdir(join(root, group), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = join(root, group, entry.name, 'package.json');
    let manifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    packages.set(manifest.name, { group, dir: `${group}/${entry.name}`, manifest });
  }
}

const errors = [];
const internalDeps = (manifest) =>
  Object.entries({
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.peerDependencies,
  }).filter(([name]) => name.startsWith('@orven/'));

for (const [name, { group, dir, manifest }] of packages) {
  if (!/^@orven\/[a-z0-9-]+$/.test(name))
    errors.push(`${dir}: package name "${name}" must be @orven/<kebab-case>`);
  if (manifest.license !== 'Apache-2.0') errors.push(`${name}: license must be Apache-2.0`);
  if (manifest.type !== 'module') errors.push(`${name}: "type" must be "module"`);
  if (group === 'packages' && !manifest.exports)
    errors.push(`${name}: libraries must declare explicit "exports"`);

  for (const [dependency, range] of internalDeps(manifest)) {
    if (!packages.has(dependency))
      errors.push(`${name}: depends on unknown workspace package ${dependency}`);
    if (manifest.peerDependencies?.[dependency] === undefined && range !== 'workspace:*') {
      errors.push(`${name}: internal dependency ${dependency} must use "workspace:*"`);
    }
    const target = packages.get(dependency);
    if (group === 'packages' && target && target.group !== 'packages') {
      errors.push(`${name}: libraries must not depend on ${target.group} package ${dependency}`);
    }
    if (group === 'packages' && !TOOLING.has(dependency)) {
      const allowed = ALLOWED[name];
      if (!allowed) errors.push(`${name}: missing from ALLOWED in scripts/check-package-graph.mjs`);
      else if (!allowed.includes(dependency)) {
        errors.push(
          `${name}: dependency on ${dependency} violates the allowed dependency direction`,
        );
      }
    }
  }
}

// Cycle detection over every workspace edge.
const state = new Map();
const visit = (name, path) => {
  if (state.get(name) === 'done') return;
  if (state.get(name) === 'visiting') {
    errors.push(`dependency cycle: ${[...path.slice(path.indexOf(name)), name].join(' -> ')}`);
    return;
  }
  state.set(name, 'visiting');
  for (const [dependency] of internalDeps(packages.get(name).manifest)) {
    if (packages.has(dependency)) visit(dependency, [...path, name]);
  }
  state.set(name, 'done');
};
for (const name of packages.keys()) visit(name, []);

if (errors.length > 0) {
  console.error(`Package graph check failed (${errors.length} problem(s)):`);
  for (const error of errors) console.error(`  ✘ ${error}`);
  process.exit(1);
}
console.log(
  `Package graph OK: ${packages.size} workspace packages, no cycles, dependency direction respected.`,
);
