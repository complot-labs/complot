import { copyFileSync, existsSync, mkdirSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';

/**
 * Build step for the speech engine's native pieces. The speech process
 * imports `transcribe-cpp` at run time (it is left out of the bundle), so the
 * packages it needs are copied, with their license files, into
 * `out/node_modules`, where both the development build and the packaged app
 * resolve them:
 *
 *   transcribe-cpp                      the engine's JavaScript bindings
 *   @transcribe-cpp/win32-x64-cpu-vulkan transcribe.dll, ggml*.dll, licenses
 *   koffi, @koromix/koffi-win32-x64     the FFI that loads them
 *
 * The Microsoft C runtime the DLLs were linked against (14.44) goes next to
 * transcribe.dll: the speech process loads these copies first, so an older
 * runtime elsewhere on the computer cannot break the engine. A release build
 * (`--mode package`) fails without them.
 *
 * electron-builder unpacks the two native folders from the archive
 * (`asarUnpack` in electron-builder.yml): Windows can only load a DLL from a
 * real file. Main points the engine at the unpacked copy.
 */

export const NATIVE_PACKAGE = '@transcribe-cpp/win32-x64-cpu-vulkan';
export const RUNTIME_DLLS = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'] as const;
/** The linker version of the engine's DLLs: the runtime must be at least this. */
const MIN_RUNTIME = [14, 44];

interface Copy {
  readonly name: string;
  readonly keep: (relative: string) => boolean;
}

const PACKAGES: readonly Copy[] = [
  {
    name: 'transcribe-cpp',
    keep: (rel) =>
      rel === 'package.json' ||
      rel === 'LICENSE' ||
      (rel.startsWith('dist/') && rel.endsWith('.js')),
  },
  { name: NATIVE_PACKAGE, keep: () => true },
  {
    name: 'koffi',
    keep: (rel) =>
      !rel.startsWith('doc/') &&
      !rel.startsWith('vendor/') &&
      ['.js', '.cjs', '.json', '.txt'].includes(extname(rel)) &&
      rel !== 'cnoke.cjs',
  },
  {
    name: '@koromix/koffi-win32-x64',
    keep: (rel) => !rel.endsWith('.lib') && !rel.endsWith('.md'),
  },
];

/** Finds an installed package the way Node would, starting from `from`. */
function findPackage(name: string, from: string): string | null {
  let dir = from;
  for (;;) {
    const candidates = [join(dir, 'node_modules', name)];
    if (basename(dir) === 'node_modules') candidates.push(join(dir, name));
    for (const candidate of candidates) {
      if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

function copyTree(from: string, to: string, keep: (relative: string) => boolean, rel = ''): void {
  for (const entry of readdirSync(join(from, rel), { withFileTypes: true })) {
    const relative = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      copyTree(from, to, keep, relative);
      continue;
    }
    if (!keep(relative)) continue;
    const source = join(from, relative);
    const target = join(to, relative);
    if (existsSync(target)) {
      const a = statSync(source);
      const b = statSync(target);
      if (a.size === b.size && b.mtimeMs >= a.mtimeMs) continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
  }
}

function versionOf(folder: string): number[] {
  return basename(folder)
    .split('.')
    .map((part) => Number(part));
}

function atLeast(version: readonly number[], minimum: readonly number[]): boolean {
  for (let i = 0; i < minimum.length; i++) {
    const a = version[i] ?? 0;
    const b = minimum[i] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

/**
 * The newest redistributable C runtime of an installed Visual Studio (any
 * edition), or `COMPLOT_VC_RUNTIME_DIR` when set.
 */
export function findRuntime(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.COMPLOT_VC_RUNTIME_DIR;
  if (override !== undefined && override !== '') {
    return RUNTIME_DLLS.every((dll) => existsSync(join(override, dll))) ? override : null;
  }
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles].filter(
    (root): root is string => root !== undefined,
  );
  const found: Array<{ dir: string; version: number[] }> = [];
  for (const root of roots) {
    const studio = join(root, 'Microsoft Visual Studio');
    for (const year of safeList(studio)) {
      for (const edition of safeList(join(studio, year))) {
        const msvc = join(studio, year, edition, 'VC', 'Redist', 'MSVC');
        for (const version of safeList(msvc)) {
          const parsed = versionOf(version);
          if (parsed.some(Number.isNaN) || !atLeast(parsed, MIN_RUNTIME)) continue;
          for (const crt of safeList(join(msvc, version, 'x64'))) {
            const dir = join(msvc, version, 'x64', crt);
            if (
              /^Microsoft\.VC\d+\.CRT$/.test(crt) &&
              RUNTIME_DLLS.every((dll) => existsSync(join(dir, dll)))
            ) {
              found.push({ dir, version: parsed });
            }
          }
        }
      }
    }
  }
  found.sort((a, b) => (atLeast(a.version, b.version) ? -1 : 1));
  return found[0]?.dir ?? null;
}

function safeList(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

export interface SpeechNativeOptions {
  readonly root: string;
  /** The build's `out` folder. */
  readonly out: string;
  /** A release build must ship the C runtime. */
  readonly requireRuntime: boolean;
}

/** Copies the speech engine's packages and C runtime into `out/node_modules`. */
export function copySpeechNative(options: SpeechNativeOptions): { runtime: string | null } {
  const modules = join(options.out, 'node_modules');
  let from = options.root;
  for (const copy of PACKAGES) {
    const found = findPackage(copy.name, from);
    if (found === null) throw new Error(`Speech engine: package ${copy.name} is not installed`);
    copyTree(found, join(modules, copy.name), copy.keep);
    // Dependencies resolve from the package that needs them (pnpm keeps them apart).
    if (copy.name === 'transcribe-cpp') from = found;
  }
  const runtime = findRuntime();
  if (runtime === null) {
    if (options.requireRuntime) {
      throw new Error(
        'Speech engine: the Microsoft C runtime 14.44 or newer was not found. Install the ' +
          'Visual Studio Build Tools (C++ workload) or set COMPLOT_VC_RUNTIME_DIR.',
      );
    }
  } else {
    const target = join(modules, NATIVE_PACKAGE);
    for (const dll of RUNTIME_DLLS) copyFileSync(join(runtime, dll), join(target, dll));
  }
  return { runtime };
}

/** The Vite plugin: runs once the main build (which holds the speech process) is written. */
export function speechNative(options: SpeechNativeOptions): {
  name: string;
  apply: 'build';
  closeBundle(): void;
} {
  return {
    name: 'complot-speech-native',
    apply: 'build',
    closeBundle() {
      copySpeechNative(options);
    },
  };
}
