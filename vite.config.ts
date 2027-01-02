import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { coreVersion } from './scripts/coreFiles.ts';
import { collectLicences } from './scripts/licences.ts';
import { config } from './src/app/config.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
const { version: packageVersion } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
/** `scripts/plan-release.ts` sets both when a build is to be published. */
const version = process.env['BUILD_VERSION'] || packageVersion;
const extra = JSON.parse(process.env['BUILD_EXTRA'] || '{}') as Record<string, unknown>;

/** Lets the app load only its own files, and contact nothing else but Google Drive, in apps that use it. */
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'", "script-src 'self'",
  // React sets styles on elements directly.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'", "img-src 'self' data:", "manifest-src 'self'", "worker-src 'self'", `connect-src 'self'${config.drive ? ' https://www.googleapis.com' : ''}`, "base-uri 'none'", "form-action 'none'",
].join('; ');

/** Fills in the page from `config.ts`. */
function page(): Plugin {
  return {
    name: 'page',
    transformIndexHtml: { order: 'pre', handler: (html) => html.replace(/\{\{(\w+)\}\}/g, (_, name: keyof typeof config) => String(config[name])) },
  };
}

/** Adds the security policy to the built page. Left out while developing, where it would block live reload. */
function securityPolicy(): Plugin {
  return {
    name: 'security-policy',
    apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CONTENT_SECURITY_POLICY }, injectTo: 'head-prepend' }],
  };
}

/** Publishes the version number, so a running copy can name a new one, and the licences of what is bundled. */
function releaseFiles(): Plugin {
  return {
    name: 'release-files',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ version, core: coreVersion(root), ...extra })}\n` });
      this.emitFile({ type: 'asset', fileName: 'licences.txt', source: collectLicences(root) });
    },
  };
}

/**
 * Muz Core itself locks nothing, and most apps with private data do. So the browser tests of passphrases run on a build of
 * its own, which is never published.
 */
const withPassphrase = (): Plugin => ({
  name: 'with-passphrase',
  // Before the compiler, which changes the quotes.
  enforce: 'pre',
  transform: (code, id) => (process.env['WITH_PASSPHRASE'] === 'yes' && id.endsWith('/src/app/config.ts') ? code.replace('encrypt: false', 'encrypt: true').replace("files: 'open'", "files: 'locked'").replace(/ {2}googleLinkKey: .*\n/, '') : undefined),
});

let outDir = 'dist';
const rememberOutDir = (): Plugin => ({ name: 'remember-out-dir', configResolved(found) { outDir = found.build.outDir; } });

/**
 * Says what each stored file must add up to, so the browser refuses any other. Just after a release GitHub can still
 * hand out the page of the version before. Stored with the new files, that page asks for a script that is gone, and
 * the app opens blank from then on (an iPhone, 31 December 2026).
 */
const withChecksums = (entries: { url: string; revision: string | null; size: number }[]) => ({
  manifest: entries.map((entry) => {
    const file = resolve(root, outDir, entry.url);
    return existsSync(file) ? { ...entry, integrity: `sha384-${createHash('sha384').update(readFileSync(file)).digest('base64')}` } : entry;
  }),
});

export default defineConfig({
  base: `/${config.repoName}/`,
  define: { __APP_VERSION__: JSON.stringify(version), __BUILD_EXTRA__: JSON.stringify(extra) },
  plugins: [
    react(),
    withPassphrase(),
    page(),
    securityPolicy(),
    releaseFiles(),
    rememberOutDir(),
    VitePWA({
      // src/core/services/updates.ts registers the worker and decides when to switch versions.
      injectRegister: false,
      registerType: 'prompt',
      manifest: {
        name: config.appName,
        short_name: config.appName,
        description: config.description,
        lang: 'en-AU',
        display: 'standalone',
        background_color: config.themeColour,
        theme_color: config.themeColour,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}', 'licences.txt'],
        globIgnores: ['worker-fetch.js'],
        importScripts: ['worker-fetch.js'],
        manifestTransforms: [withChecksums],
        cleanupOutdatedCaches: true,
        // The trial of icons has words after a `?`, which would open the app instead.
        navigateFallbackDenylist: [/\/icon-test\.html/],
        // All of Muz's apps share one address, so keep this app's cache apart.
        cacheId: config.repoName,
      },
    }),
  ],
  // The security policy refuses fonts written into the stylesheet, so keep every file separate.
  build: { target: 'es2022', assetsInlineLimit: 0 },
  test: { environment: 'node', include: ['{src,scripts}/**/*.test.{ts,tsx}'],
    // Some go through a dozen rounds, and GitHub's machines are sometimes several times slower than usual.
    testTimeout: 30_000 },
});
