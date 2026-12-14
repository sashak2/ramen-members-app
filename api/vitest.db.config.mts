import { defineConfig } from 'vitest/config';

// Vitest settings for `npm run test:db -w @ramen/api` (M10.1): tests against
// DynamoDB Local (a real DynamoDB engine that runs on your own computer, made
// by AWS). On the laptop it runs with Java 21; in CI it runs as a Docker
// "service container" next to the job (ci.yml).
export default defineConfig({
  test: {
    include: ['test-db/**/*.test.ts'],
    // Runs once before all test files: stops with a clear message if
    // DynamoDB Local isn't running, instead of 20 confusing failures.
    globalSetup: ['test-db/global-setup.ts'],
    // DynamoDB Local is fast, but its first request starts Java's engine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
