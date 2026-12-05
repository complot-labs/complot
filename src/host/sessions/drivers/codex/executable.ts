/**
 * Finding the tool's real executable and its version.
 *
 * On Windows the tool is usually installed with npm, which puts a `codex.cmd`
 * launcher on the PATH; that launcher only starts a native `codex.exe` that
 * ships inside the package. The driver starts that native file directly, never
 * the launcher: a `.cmd` needs a shell, and a shell adds a console and
 * quoting rules of its own.
 */

import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, extname, join } from 'node:path';
import { killTree } from './process.ts';

export interface Executable {
  readonly path: string;
  /** What the tool's own launcher would add to the environment. */
  readonly env: Readonly<Record<string, string>>;
}

export interface ResolveInput {
  readonly override: string | null;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly isFile?: (path: string) => boolean;
  readonly realpath?: (path: string) => string;
}

const TRIPLE: Readonly<Record<string, string>> = {
  x64: 'x86_64-pc-windows-msvc',
  arm64: 'aarch64-pc-windows-msvc',
};

function defaultIsFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function defaultRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function pathDirs(env: ResolveInput['env']): string[] {
  const raw = env.PATH ?? env.Path ?? '';
  return raw
    .split(delimiter)
    .map((dir) => dir.trim().replace(/^"|"$/g, ''))
    .filter((dir) => dir !== '');
}

/** The native binary inside an npm install of the tool, under each known layout. */
function nativeCandidates(packageRoot: string, arch: string): string[] {
  const triple = TRIPLE[arch];
  if (!triple) return [];
  const platformPackage = join(packageRoot, 'node_modules', '@openai', `codex-win32-${arch}`);
  return [
    join(platformPackage, 'vendor', triple, 'bin', 'codex.exe'),
    join(platformPackage, 'vendor', triple, 'codex', 'codex.exe'),
    join(packageRoot, 'vendor', triple, 'bin', 'codex.exe'),
    join(packageRoot, 'vendor', triple, 'codex', 'codex.exe'),
  ];
}

function fromPackage(
  packageRoot: string,
  input: ResolveInput,
  isFile: (path: string) => boolean,
  realpath: (path: string) => string,
): Executable | null {
  for (const candidate of nativeCandidates(packageRoot, input.arch)) {
    if (isFile(candidate)) {
      return {
        path: candidate,
        env: { CODEX_MANAGED_BY_NPM: '1', CODEX_MANAGED_PACKAGE_ROOT: realpath(packageRoot) },
      };
    }
  }
  return null;
}

/** The package folder next to an npm launcher (`<prefix>\codex.cmd` → `<prefix>\node_modules\@openai\codex`). */
function packageNextTo(launcher: string): string {
  return join(dirname(launcher), 'node_modules', '@openai', 'codex');
}

/**
 * The executable to start: the person's override, then the native binary of
 * an npm install (found from the launcher on the PATH or the default npm
 * folder), then a `codex.exe` on the PATH. `null` when none exists.
 */
export function resolveExecutable(input: ResolveInput): Executable | null {
  const isFile = input.isFile ?? defaultIsFile;
  const realpath = input.realpath ?? defaultRealpath;
  const windows = input.platform === 'win32';

  if (input.override) {
    const override = input.override;
    const extension = extname(override).toLowerCase();
    if (windows && (extension === '.cmd' || extension === '.ps1' || extension === '')) {
      const native = fromPackage(packageNextTo(override), input, isFile, realpath);
      if (native) return native;
    }
    return isFile(override) ? { path: override, env: {} } : null;
  }

  if (!windows) {
    for (const dir of pathDirs(input.env)) {
      const candidate = join(dir, 'codex');
      if (isFile(candidate)) return { path: candidate, env: {} };
    }
    return null;
  }

  const roots: string[] = [];
  for (const dir of pathDirs(input.env)) {
    if (isFile(join(dir, 'codex.cmd')) || isFile(join(dir, 'codex.ps1'))) {
      roots.push(join(dir, 'node_modules', '@openai', 'codex'));
    }
  }
  if (input.env.APPDATA)
    roots.push(join(input.env.APPDATA, 'npm', 'node_modules', '@openai', 'codex'));
  for (const root of roots) {
    const native = fromPackage(root, input, isFile, realpath);
    if (native) return native;
  }

  for (const dir of pathDirs(input.env)) {
    const candidate = join(dir, 'codex.exe');
    if (isFile(candidate)) return { path: candidate, env: {} };
  }
  return null;
}

/** `codex-cli 0.172.0` → `0.172.0`. */
export function parseVersion(output: string): string | null {
  const match = /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(output);
  return match?.[1] ?? null;
}

/**
 * Runs `<exe> --version`. Hidden, bounded in time. An abort of `signal` stops
 * its tree by PID; it then settles (with null) once the process is gone.
 */
export function readVersion(executable: Executable, signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(null);
      return;
    }
    const stop = () => {
      if (child.pid !== undefined) void killTree(child.pid);
    };
    const child = execFile(
      executable.path,
      ['--version'],
      {
        windowsHide: true,
        timeout: 15_000,
        maxBuffer: 64 * 1024,
        env: { ...process.env, ...executable.env },
      },
      (error, stdout) => {
        signal?.removeEventListener('abort', stop);
        resolve(error || signal?.aborted ? null : parseVersion(String(stdout)));
      },
    );
    signal?.addEventListener('abort', stop, { once: true });
  });
}
