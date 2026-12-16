import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function syncFirebaseEnvFromDotEnv(): void {
  const dotEnvPath = path.resolve(import.meta.dirname, '.env');
  if (!fs.existsSync(dotEnvPath)) return;
  try {
    const parsed = dotenv.parse(fs.readFileSync(dotEnvPath, 'utf8'));
    for (const [key, val] of Object.entries(parsed)) {
      if (!key.startsWith('VITE_FIREBASE_') || !val) continue;
      const existing = (process.env[key] ?? '').trim();
      const isInvalidPlaceholder =
        !existing ||
        existing === 'Admin@123' ||
        (key === 'VITE_FIREBASE_DATABASE_URL' && !existing.startsWith('http'));
      if (isInvalidPlaceholder) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable .env
  }
}

export default defineConfig(() => {
  syncFirebaseEnvFromDotEnv();
  return {
    plugins: [
      react(),
      tailwindcss(),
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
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
