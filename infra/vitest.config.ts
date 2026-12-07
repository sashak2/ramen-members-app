import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Building a stack bundles the Lambda code with esbuild, which can take
    // several seconds (more on Windows). The default limit is 5 seconds.
    testTimeout: 60_000,
  },
});
