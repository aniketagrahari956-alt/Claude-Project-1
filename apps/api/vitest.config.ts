import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // integration tests share one database: run files sequentially
    fileParallelism: false,
    setupFiles: ['./test/setup.ts'],
    globalSetup: ['./test/globalSetup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
