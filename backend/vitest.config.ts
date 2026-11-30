import { defineConfig } from 'vitest/config';
import { testEnv } from './tests/testEnv';

export default defineConfig({
  test: {
    env: testEnv,
    globalSetup: ['./tests/globalSetup.ts'],
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
