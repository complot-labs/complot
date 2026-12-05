import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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
interface Manifest {
  readonly version?: string;
  readonly license?: string | { readonly type?: string };
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}

function manifest(...path: string[]): Manifest {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, ...path), 'utf8')) as Manifest;
}

/**
 * What Settings → About shows: the version of package.json, the commit the
 * build was made from, and the packages the app is built with, each with the
 * license its own manifest declares.
 */
const own = manifest('package.json');
const version = own.version ?? '';

function packages(): { name: string; version: string; license: string }[] {
  const names = [...Object.keys(own.dependencies ?? {}), ...Object.keys(own.devDependencies ?? {})];
  return names
    .sort((a, b) => a.localeCompare(b))
    .flatMap((name) => {
      try {
        const found = manifest('node_modules', name, 'package.json');
        const license =
          typeof found.license === 'string' ? found.license : (found.license?.type ?? '');
        return [{ name, version: found.version ?? '', license }];
      } catch {
        return [];
      }
    });
}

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
      'import.meta.env.COMPLOT_VERSION': JSON.stringify(version),
      'import.meta.env.COMPLOT_COMMIT': JSON.stringify(commit()),
      'import.meta.env.COMPLOT_PACKAGES': JSON.stringify(packages()),
    },
    build: {
      minify: true,
      rolldownOptions: {
        input: { index: resolve(import.meta.dirname, 'src/renderer/index.html') },
      },
    },
  },
}));
