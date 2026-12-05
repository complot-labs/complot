import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, dirname, join, win32 } from 'node:path';
import type { ShellInfo, ShellKind } from '../../shared/terminal';

/**
 * Finds the shells installed on this machine, in the order the default is
 * picked: PowerShell 7, Windows PowerShell, Command Prompt, Git Bash, then each
 * WSL distribution. WSL distributions are offered as shells only; the app
 * never runs anything inside them by itself.
 */

export interface ShellSpec extends ShellInfo {
  /** The distribution name, for `wsl`. */
  readonly distro?: string;
  /** Git for Windows' install folder, for `gitbash` (to map MSYS paths). */
  readonly gitRoot?: string;
}

type Env = Readonly<Record<string, string | undefined>>;

/** Case-insensitive lookup, as Windows environment names are. */
export function envValue(env: Env, name: string): string | undefined {
  const direct = env[name];
  if (direct !== undefined) return direct;
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower) return value;
  }
  return undefined;
}

/** Finds an executable on PATH (the name includes its extension). */
export function onPath(name: string, env: Env): string | undefined {
  const path = envValue(env, 'PATH') ?? '';
  for (const dir of path.split(delimiter)) {
    const trimmed = dir.trim().replace(/^"(.*)"$/, '$1');
    if (trimmed === '') continue;
    const candidate = join(trimmed, name);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function firstExisting(paths: readonly (string | undefined)[]): string | undefined {
  for (const path of paths) if (path !== undefined && existsSync(path)) return path;
  return undefined;
}

function under(base: string | undefined, ...parts: string[]): string | undefined {
  return base === undefined || base === '' ? undefined : win32.join(base, ...parts);
}

/** Git for Windows' install folder, from the standard places or from `git.exe` on PATH. */
export function findGitRoot(env: Env): string | undefined {
  const candidates = [
    under(envValue(env, 'ProgramFiles'), 'Git'),
    under(envValue(env, 'ProgramW6432'), 'Git'),
    under(envValue(env, 'ProgramFiles(x86)'), 'Git'),
    under(envValue(env, 'LOCALAPPDATA'), 'Programs', 'Git'),
  ];
  const git = onPath('git.exe', env);
  if (git !== undefined) {
    // <root>\cmd\git.exe or <root>\mingw64\bin\git.exe
    const dir = dirname(git);
    candidates.unshift(dirname(dir), dirname(dirname(dir)));
  }
  for (const root of candidates) {
    if (root !== undefined && existsSync(win32.join(root, 'bin', 'bash.exe'))) return root;
  }
  return undefined;
}

/** Parses `wsl.exe --list --quiet` output (UTF-16LE, one name per line). */
export function parseWslList(output: Buffer): string[] {
  const text = output.includes(0) ? output.toString('utf16le') : output.toString('utf8');
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/\0/g, '').trim())
    .filter((line) => line !== '' && /^[\w.-]+$/.test(line));
}

function listWslDistros(wsl: string): Promise<string[]> {
  return new Promise((resolve) => {
    execFile(
      wsl,
      ['--list', '--quiet'],
      { encoding: 'buffer', timeout: 4000, windowsHide: true },
      (error, stdout) => resolve(error ? [] : parseWslList(stdout)),
    );
  });
}

function spec(kind: ShellKind, label: string, path: string, extra?: Partial<ShellSpec>): ShellSpec {
  return { id: kind, kind, label, path, integration: kind !== 'wsl', ...extra };
}

export async function detectShells(env: Env = process.env): Promise<ShellSpec[]> {
  const shells: ShellSpec[] = [];
  const systemRoot = envValue(env, 'SystemRoot') ?? 'C:\\Windows';

  const pwsh =
    onPath('pwsh.exe', env) ??
    firstExisting([
      under(envValue(env, 'ProgramFiles'), 'PowerShell', '7', 'pwsh.exe'),
      under(envValue(env, 'ProgramW6432'), 'PowerShell', '7', 'pwsh.exe'),
      under(envValue(env, 'ProgramFiles'), 'PowerShell', '7-preview', 'pwsh.exe'),
    ]);
  if (pwsh !== undefined) shells.push(spec('pwsh', 'PowerShell', pwsh));

  const powershell = firstExisting([
    win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
  ]);
  if (powershell !== undefined) shells.push(spec('powershell', 'Windows PowerShell', powershell));

  const cmd = firstExisting([
    envValue(env, 'ComSpec'),
    win32.join(systemRoot, 'System32', 'cmd.exe'),
  ]);
  if (cmd !== undefined) shells.push(spec('cmd', 'Command Prompt', cmd));

  const gitRoot = findGitRoot(env);
  if (gitRoot !== undefined) {
    shells.push(spec('gitbash', 'Git Bash', win32.join(gitRoot, 'bin', 'bash.exe'), { gitRoot }));
  }

  const wsl = firstExisting([win32.join(systemRoot, 'System32', 'wsl.exe')]);
  if (wsl !== undefined) {
    for (const distro of await listWslDistros(wsl)) {
      shells.push(spec('wsl', distro, wsl, { id: `wsl:${distro}`, distro }));
    }
  }
  return shells;
}

/** The shell to use: the requested id, else the setting, else the first one found. */
export function pickShell(
  shells: readonly ShellSpec[],
  requested: string | undefined,
  setting: string,
): ShellSpec | undefined {
  if (requested !== undefined) return shells.find((shell) => shell.id === requested);
  return shells.find((shell) => shell.id === setting) ?? shells[0];
}
