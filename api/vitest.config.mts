import { defineConfig } from 'vitest/config';

// Vitest settings for `npm test -w @ramen/api` (added in M10.1).
// Before M10 the api had no config file, and Vitest ran every *.test.ts it
// found. Now the DynamoDB Local tests live in test-db/ and need Java, so this
// list keeps them OUT of the normal, fast run. They have their own config
// (vitest.db.config.mts) and npm script (test:db).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
});
