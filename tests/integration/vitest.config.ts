import { defineOrvenVitestConfig } from '@orven/config/vitest';

// Every test here talks to PostgreSQL, so files are plain *.test.ts run sequentially.
export default defineOrvenVitestConfig({
  test: { fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000 },
});
