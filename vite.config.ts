import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function resolveCommitSha(): string {
  const envSha =
    process.env.CF_PAGES_COMMIT_SHA ??
    process.env.WORKERS_CI_COMMIT_SHA ??
    process.env.GITHUB_SHA;
  if (envSha && envSha.trim().length >= 7) {
    return envSha.trim().slice(0, 7);
  }
  try {
    return execSync('git rev-parse --short HEAD', {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    return 'local';
  }
}

const APP_COMMIT_SHA = resolveCommitSha();
const APP_BUILD_TIME = new Date().toISOString();

/**
 * Copia os binários WASM/MJS do onnxruntime-web para public/ort
 * garantindo execução 100% local e offline sem depender de CDN.
 */
function copyOrtAssetsPlugin(): Plugin {
  const neededFiles = new Set([
    'ort-wasm-simd-threaded.wasm',
    'ort-wasm-simd-threaded.mjs',
  ]);

  const copyFiles = () => {
    const srcDir = path.resolve(__dirname, 'node_modules/onnxruntime-web/dist');
    const destDir = path.resolve(__dirname, 'public/ort');
    if (!fs.existsSync(srcDir)) return;

    fs.mkdirSync(destDir, { recursive: true });
    // Remove variantes não usadas para não inflar dist/
    for (const existing of fs.readdirSync(destDir)) {
      if (!neededFiles.has(existing)) {
        fs.unlinkSync(path.join(destDir, existing));
      }
    }

    for (const file of neededFiles) {
      const srcPath = path.join(srcDir, file);
      const destPath = path.join(destDir, file);
      if (fs.existsSync(srcPath) && !fs.existsSync(destPath)) {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  };

  return {
    name: 'copy-ort-wasm-assets',
    buildStart() {
      copyFiles();
    },
    configureServer() {
      copyFiles();
    },
  };
}

const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

export default defineConfig({
  define: {
    __APP_COMMIT_SHA__: JSON.stringify(APP_COMMIT_SHA),
    __APP_BUILD_TIME__: JSON.stringify(APP_BUILD_TIME),
  },
  plugins: [
    copyOrtAssetsPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'BoiScanner — Contador de Gado IA',
        short_name: 'BoiScanner',
        description:
          'Contagem e classificação de gado (bezerro, vaca, boi) no navegador em modo Porteira e A Pasto.',
        theme_color: '#0B1110',
        background_color: '#0B1110',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'pt-BR',
        icons: [
          {
            src: 'icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,svg}'],
        globIgnores: ['**/ort/**'],
        runtimeCaching: [
          {
            urlPattern: /\/ort\/.*\.(?:wasm|mjs)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ort-runtime-cache',
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
          {
            urlPattern: /\/models\/.*\.onnx(?:\?.*)?$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'onnx-models-cache-v2',
              expiration: {
                maxEntries: 4,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
            },
          },
        ],
      },
    }),
  ],
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  server: {
    host: true,
    allowedHosts: true,
    headers: securityHeaders,
  },
  preview: {
    host: true,
    allowedHosts: true,
    headers: securityHeaders,
  },
});
