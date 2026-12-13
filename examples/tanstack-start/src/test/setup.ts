import { afterEach } from 'vitest';

// React Testing Library cleans up automatically only when a test framework exposes
// global `afterEach`; Vitest does not by default, so unmount explicitly.
afterEach(async () => {
  if (typeof document !== 'undefined') {
    const { cleanup } = await import('@testing-library/react');
    cleanup();
  }
});
