import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import { speechNative } from './src/voice/build-native';

/**
 * `electron-vite build --mode package` is the release build (see the `package`
 * script): development pages are compiled out of it. Every other build,
 * including the one the smoke test and `pnpm shot` run, keeps them.
 */
export default defineConfig(({ mode }) => ({
  main: {
    plugins: [
      speechNative({
        root: import.meta.dirname,
        out: resolve(import.meta.dirname, 'out'),
        requireRuntime: mode === 'package',
      }),
    ],
    build: {
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/main/index.ts') },
        // The speech engine loads native code: copied beside the build, not bundled.
        external: ['transcribe-cpp', 'koffi'],
      },
    },
  },
  preload: {
    build: {
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/preload/index.ts') },
        // Sandboxed preload scripts cannot be ES modules.
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    root: resolve(import.meta.dirname, 'src/renderer'),
    plugins: [react(), tailwindcss()],
    define: {
      'import.meta.env.COMPLOT_DEV_PAGES': JSON.stringify(mode !== 'package'),
    },
    build: {
      minify: true,
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/renderer/index.html') },
      },
    },
  },
}));
