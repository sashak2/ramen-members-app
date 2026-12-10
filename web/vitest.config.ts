import { defineConfig } from 'vitest/config';

// Vitest settings for the web app (M5.1). A separate file from vite.config.ts,
// so the tests don't load the PWA plugin. Vitest uses this file when it exists.
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    // "node": tests run in Node.js (it has fetch and Response, like a browser).
    // Screen tests (M5.3) will switch to a browser-like environment.
    environment: 'node',
  },
});
