// Removes generated artifacts of the workspace package in the current directory.
// Usage (from a package script): node ../../scripts/clean-package.mjs [extra paths...]
import { rm } from 'node:fs/promises';

const targets = ['dist', '.turbo', 'coverage', ...process.argv.slice(2)];
await Promise.all(targets.map((target) => rm(target, { recursive: true, force: true })));
