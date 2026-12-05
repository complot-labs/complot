import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

/**
 * Where the installed Claude Code executable is: the path the person set,
 * then the native installer's place, then PATH. Always a real `.exe`, never
 * a script shim.
 */
export type Located =
  | { readonly found: true; readonly path: string }
  | { readonly found: false; readonly overrideMissing: string | null };

const EXE = process.platform === 'win32' ? 'claude.exe' : 'claude';

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function locateClaude(
  override: string | null,
  env: NodeJS.ProcessEnv = process.env,
): Located {
  if (override !== null && override.trim() !== '') {
    const path = override.trim();
    return isFile(path) ? { found: true, path } : { found: false, overrideMissing: path };
  }
  const home = env.USERPROFILE ?? homedir();
  const native = join(home, '.local', 'bin', EXE);
  if (isFile(native)) return { found: true, path: native };

  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (dir.trim() === '') continue;
    const direct = join(dir, EXE);
    if (isFile(direct)) return { found: true, path: direct };
    // A package-manager shim (`claude.cmd`): the real executable sits in its package.
    if (process.platform === 'win32' && existsSync(join(dir, 'claude.cmd'))) {
      const packageDir = join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
      for (const candidate of [join(packageDir, 'bin', EXE), join(packageDir, EXE)]) {
        if (isFile(candidate)) return { found: true, path: candidate };
      }
    }
  }
  return { found: false, overrideMissing: null };
}

export function folderOf(path: string): string {
  return dirname(path);
}
