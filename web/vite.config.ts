import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// M5.1: on the laptop, the dev server answers /config.json with
// web/config.local.json (made by "npm run dev-web-config -w @ramen/infra").
// The file is git-ignored and never part of a build: deployed apps get
// their config.json from CDK.
// Same address as CONFIG_PATH in src/config.ts. Written out here because
// Vite's future config loader can't import ./src/config without an extension.
const CONFIG_PATH = '/config.json';
const LOCAL_CONFIG = fileURLToPath(
  new URL('./config.local.json', import.meta.url),
);

function localConfig(): Plugin {
  return {
    name: 'ramen-local-config',
    apply: 'serve', // only for "vite" (dev server), not for "vite build"
    configureServer(server) {
      server.middlewares.use(CONFIG_PATH, (_req, res) => {
        // Read the file on every request, so a new one is used without a restart.
        readFile(LOCAL_CONFIG, 'utf8').then(
          (text) => {
            res.setHeader('content-type', 'application/json');
            res.setHeader('cache-control', 'no-cache');
            res.end(text);
          },
          () => {
            res.statusCode = 404;
            res.setHeader('content-type', 'text/plain');
            res.end(
              'No web/config.local.json. Run: npm run dev-web-config -w @ramen/infra',
            );
          },
        );
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    localConfig(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        // The service worker answers page loads ("navigations") with the
        // app's index.html. Opening /config.json in a tab is a navigation
        // too, so leave that one to the network: the real file is shown.
        navigateFallbackDenylist: [/^\/config\.json$/],
        // M9.3: don't pre-download the staff camera file (jsQR, ~50 KB
        // compressed) on every phone. It is loaded only when the scan screen
        // opens, and staff mode needs the internet anyway. The first pattern
        // is Workbox's own default, kept because this list replaces it.
        globIgnores: ['**/node_modules/**/*', 'assets/CameraView-*.js'],
      },
      manifest: {
        name: 'Ramen Shop Members',
        short_name: 'Ramen',
        description: 'Digital stamp card for Ramen Shop members (demo)',
        start_url: '/',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#b91c1c',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
    }),
  ],
});
