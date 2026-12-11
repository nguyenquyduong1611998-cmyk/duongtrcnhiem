import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {packedUiDefines} from './functions/_shared/phase12b-packed-config.mjs';

export default defineConfig(({mode}) => {
  const uiDefines = packedUiDefines(loadEnv(mode, process.cwd(), 'VITE_'));
  // Only expose a boolean derived from the already required release opt-in.
  const release=loadEnv(mode, process.cwd(), 'PHASE4_RELEASE_HOST_OPT_IN').PHASE4_RELEASE_HOST_OPT_IN==='true';
  return {
    define: {...uiDefines,'import.meta.env.VITE_RELEASE_HOST_OPT_IN':JSON.stringify(release?'true':'false')}, 
   
base: process.env.VITE_FIREBASE_ENV === 'staging'
  ? '/'
  : '/duongtrcnhiem/',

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
