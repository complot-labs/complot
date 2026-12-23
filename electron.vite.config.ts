import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';
import { thirdPartyNotices } from './scripts/build/notices';
import { pocketPage } from './scripts/build/pocket';
import { speechNative } from './src/voice/build-native';

/**
 * `electron-vite build --mode package` is the release build (see the `package`
 * script): development pages are compiled out of it. Every other build,
 * including the one the smoke test and `pnpm shot` run, keeps them.
 */
interface Manifest {
  readonly version?: string;
}

/**
 * What Settings → About shows: the version of package.json and the commit the
 * build was made from. The notices of the packages the app ships are written
 * by the build itself (`scripts/build/notices.ts`).
 */
const own = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
) as Manifest;
const version = own.version ?? '';

function commit(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: import.meta.dirname,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

export default defineConfig(({ mode }) => {
  const out = resolve(import.meta.dirname, 'out');
  // One collector for the three builds; the renderer's, which runs last, writes the file.
  const notices = thirdPartyNotices({
    root: import.meta.dirname,
    out,
    extra: resolve(import.meta.dirname, 'resources/licenses'),
    // The reset and the utilities of the window's stylesheet.
    always: ['tailwindcss'],
  });
  return {
    main: {
      plugins: [
        speechNative({ root: import.meta.dirname, out, requireRuntime: mode === 'package' }),
        notices.plugin('main'),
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
      plugins: [notices.plugin('preload')],
      build: {
        rolldownOptions: {
          input: {
            index: resolve(import.meta.dirname, 'src/preload/index.ts'),
            // The conversation layer over an agent's page: its own small document.
            layer: resolve(import.meta.dirname, 'src/preload/layer.ts'),
            // Every page of the browser's tabs: no quiet passkey request falls through to the system's dialog.
            page: resolve(import.meta.dirname, 'src/preload/page.ts'),
          },
          // Sandboxed preload scripts cannot be ES modules.
          output: { format: 'cjs', entryFileNames: '[name].cjs' },
        },
      },
    },
    renderer: {
      root: resolve(import.meta.dirname, 'src/renderer'),
      plugins: [
        react(),
        tailwindcss(),
        notices.plugin('renderer'),
        // The page a paired phone opens: built after the window, from the same code.
        pocketPage({ root: import.meta.dirname, out, dev: mode !== 'package' }),
      ],
      worker: { plugins: () => [notices.plugin('worker')] },
      define: {
        'import.meta.env.COMPLOT_DEV_PAGES': JSON.stringify(mode !== 'package'),
        'import.meta.env.COMPLOT_VERSION': JSON.stringify(version),
        'import.meta.env.COMPLOT_COMMIT': JSON.stringify(commit()),
      },
      build: {
        minify: true,
        rolldownOptions: {
          input: {
            index: resolve(import.meta.dirname, 'src/renderer/index.html'),
            layer: resolve(import.meta.dirname, 'src/renderer/layer.html'),
          },
        },
      },
    },
  };
});
