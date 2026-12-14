import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // The Monty sandbox spawns native worker subprocesses; forked workers keep
    // every test file's pool independent.
    pool: 'forks',
  },
});
