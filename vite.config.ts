import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        devOptions: {
          // Disabled in dev because vite-plugin-pwa's dev SW registration calls import.meta.hot.send()
          // before WebSocket connect (and throws SendBeforeConnectError when DISABLE_HMR=true in Vite 6).
          // Production builds still emit the full Workbox service worker and web manifest cleanly.
          enabled: false,
        },
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'Zill Bill — Unified Restaurant Operating System',
          short_name: 'Zill Bill',
          description:
            'Unified Restaurant POS, Kitchen Display System, Connected Ordering, Payments, and Multi-Branch Restaurant ERP.',
          start_url: '/',
          scope: '/',
          display: 'fullscreen',
          display_override: ['fullscreen', 'standalone', 'minimal-ui'],
          orientation: 'any',
          theme_color: '#101820',
          background_color: '#F7F8F3',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Every deploy purges the previous precache: the new service
          // worker activates immediately, claims open tabs and deletes
          // outdated caches, then main.tsx reloads once on takeover.
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          // Precache only the app shell. Marketing mockups and food
          // photography are heavy (previously ~20 MB precache) and load
          // on demand via runtime caching instead of blocking install.
          // App-*.js is the operational bundle (Till/Waiter/KDS inside):
          // without it in precache an offline refresh on the same
          // sarayenawab.zillbill.com/waiter|/pos address cannot boot.
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          globPatterns: ['index.html', 'assets/index-*.{js,css}', 'assets/App-*.{js,css}', '*.{ico,svg,woff2}'],
          globIgnores: ['**/mockups/**', 'src/assets/**', '**/*.{jpg,jpeg,webp,png}'],
          // Auth/admin navigations must always hit the network for a fresh
          // index.html: a stale precached shell predates newer routes
          // (e.g. /admin/login) and renders NotFound for them.
          navigateFallbackDenylist: [/^\/api\//, /^\/admin(\/|$)/, /^\/login(\/|$)/, /^\/reset-password(\/|$)/, /^\/(pos|owner|waiter|kitchen|pay)(\/|$)/, /^\/t\//],
          runtimeCaching: [
            {
              // Operational navigations: FRESH shell online (Terminal
              // Recovery fix — never serve a stale precached shell that
              // predates newer routes), cached shell offline so the
              // SAME tenant address (/waiter, /pos) opens with the
              // internet down and orders go to the LAN Edge Hub.
              // NetworkFirst + short timeout: online always wins;
              // only a dead/slow network falls back to the last shell
              // this terminal actually loaded, then the precached one.
              urlPattern: ({request, url}) =>
                request.mode === 'navigate' &&
                /^\/(pos|owner|waiter|kitchen|pay|admin|login|reset-password)(\/|$)|^\/t\//.test(url.pathname),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'restu-shell-cache',
                networkTimeoutSeconds: 3,
                cacheableResponse: {statuses: [200]},
                expiration: {maxEntries: 20, maxAgeSeconds: 7 * 24 * 60 * 60},
                plugins: [
                  {
                    handlerDidError: async () =>
                      (await caches.match('/index.html', {ignoreSearch: true})) || Response.error(),
                  },
                ],
              },
            },
            {
              urlPattern: ({url}) => url.pathname.startsWith('/assets/'),
              handler: 'CacheFirst',
              options: {cacheName: 'restu-assets-cache', cacheableResponse: {statuses: [200]}, expiration: {maxEntries: 300, maxAgeSeconds: 30 * 24 * 60 * 60}},
            },
            {
              urlPattern: ({request}) => request.destination === 'image',
              handler: 'CacheFirst',
              options: {
                cacheName: 'restu-images-cache',
                expiration: {
                  maxEntries: 120,
                  maxAgeSeconds: 30 * 24 * 60 * 60,
                },
              },
            },
            {
              // PWA-001: Never cache authenticated session/tenant context in shared SW storage
              urlPattern: ({url}) => url.pathname.startsWith('/api/v1/session/context'),
              handler: 'NetworkOnly',
            },
          ],
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@zb': path.resolve(__dirname, 'src/zb-site'),
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
