// Removes root-level generated artifacts that are not owned by a workspace package.
import { rm } from 'node:fs/promises';

const targets = ['.turbo', 'coverage', 'playwright-report', 'test-results'];
await Promise.all(targets.map((target) => rm(target, { recursive: true, force: true })));
console.log(`Removed root artifacts: ${targets.join(', ')}`);
