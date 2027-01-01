import { execSync } from 'node:child_process';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

function resolveBuildCommit(): string {
  const envSha = process.env.GITHUB_SHA?.trim();
  if (envSha) return envSha.slice(0, 7);
  try {
    const sha = execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (sha) return sha;
  } catch {
    // Fallback when building outside a git checkout
  }
  return 'dev';
}

const PROD_CSP =
  "default-src 'self'; " +
  "script-src 'self' https://accounts.google.com https://apis.google.com https://gc.zgo.at; " +
  "style-src 'self' 'unsafe-inline' https://accounts.google.com; " +
  "img-src 'self' data: https://*.googleusercontent.com https://*.goatcounter.com; " +
  "connect-src 'self' https://www.googleapis.com https://accounts.google.com https://*.goatcounter.com; " +
  'frame-src https://accounts.google.com https://docs.google.com https://drive.google.com; ' +
  "object-src 'none'; " +
  "base-uri 'self'; " +
  "form-action 'self';";

/**
 * Inject strict CSP (no 'unsafe-inline' in script-src) in production builds only,
 * so Vite dev HMR / React Refresh continues to work during local development.
 */
const prodCspPlugin: Plugin = {
  name: 'taskigrafo-prod-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const cspTag = `<meta http-equiv="Content-Security-Policy" content="${PROD_CSP}" />`;
    return html.replace(
      '<meta name="referrer" content="strict-origin-when-cross-origin" />',
      `<meta name="referrer" content="strict-origin-when-cross-origin" />\n    ${cspTag}`,
    );
  },
};

export default defineConfig({
  base: './',
  define: {
    __APP_COMMIT__: JSON.stringify(resolveBuildCommit()),
  },
  plugins: [
    react(),
    tailwindcss(),
    prodCspPlugin,
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'pwa-192x192.png', 'pwa-512x512.png', 'theme-init.js'],
      devOptions: {
        enabled: true,
        type: 'module',
      },
      manifest: {
        name: 'Taskigrafo — Hierarchical Todo',
        short_name: 'Taskigrafo',
        description:
          'Fast, tactile, offline-first hierarchical todo app with interactive graph and priority-sorted list views.',
        theme_color: '#0f172a',
        background_color: '#f8fafc',
        display: 'standalone',
        start_url: './',
        scope: './',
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
            purpose: 'any maskable',
          },
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallbackDenylist: [/\/privacy\.html$/, /\/terms\.html$/],
        runtimeCaching: [],
      },
    }),
  ],
});
