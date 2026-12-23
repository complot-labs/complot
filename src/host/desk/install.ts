import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import type { TerminalProgram } from '../terminal/service';
import { envValue, onPath } from '../terminal/shells';
import type { ToolProgram } from './tools';

/**
 * Installing a tool in the terminal it was asked for in: the maker's own line, seen as it runs, in
 * Windows' own PowerShell. Started by nothing but the person's press on a tool that is missing.
 */

const POWERSHELL = join(
  process.env.SystemRoot ?? 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe',
);

const quoted = (text: string): string => `'${text.replace(/'/g, "''")}'`;

/** The title of the install's window carries the person's PATH once it is over (`pathFrom`). */
const PATH_MARK = 'complot-path:';

/**
 * The line in a PowerShell of its own, so one that ends its shell does not end the terminal's
 * before the PATH it changed is told: the app started with the one before.
 */
export function installProgram(line: string): TerminalProgram {
  const script = [
    `Write-Host ${quoted(`> ${line}`)} -ForegroundColor DarkGray`,
    `& ${quoted(POWERSHELL)} -NoLogo -NoProfile -ExecutionPolicy Bypass -Command ${quoted(line)}`,
    '$code = $LASTEXITCODE',
    "$path = [Environment]::GetEnvironmentVariable('Path','User') + ';' + [Environment]::GetEnvironmentVariable('Path','Machine')",
    `$Host.UI.RawUI.WindowTitle = ${quoted(PATH_MARK)} + $path`,
    'exit $code',
  ].join('; ');
  return {
    file: POWERSHELL,
    args: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
    label: 'PowerShell',
  };
}

/** The PATH an install left, from the title that carries it; null for any other title. */
export function pathFrom(title: string): string | null {
  const at = title.indexOf(PATH_MARK);
  return at === -1 ? null : title.slice(at + PATH_MARK.length);
}

/** `current` with the folders of `now` it does not have, at the end. */
export function joinPaths(current: string, now: string): string {
  const known = new Set(
    current.split(delimiter).map((dir) => dir.trim().replace(/\\+$/, '').toLowerCase()),
  );
  const added = now
    .split(delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir !== '' && !dir.includes('%'))
    .filter((dir) => {
      const key = dir.replace(/\\+$/, '').toLowerCase();
      if (known.has(key)) return false;
      known.add(key);
      return true;
    });
  return added.length === 0 ? current : [current, ...added].join(delimiter);
}

const PI_SCRIPT = join(
  'node_modules',
  '@earendil-works',
  'pi-coding-agent',
  'dist',
  'bundle',
  'cli.js',
);

/** Pi on this computer: its own program, or the script of its npm package run by Node. */
export function locatePi(env: NodeJS.ProcessEnv = process.env): ToolProgram | null {
  const exe = onPath('pi.exe', env);
  if (exe !== undefined) return { file: exe, before: [] };
  const appData = envValue(env, 'APPDATA');
  const launchers = [onPath('pi.cmd', env), appData && join(appData, 'npm', 'pi.cmd')];
  for (const launcher of launchers) {
    if (!launcher || !existsSync(launcher)) continue;
    const script = join(dirname(launcher), PI_SCRIPT);
    const node = [join(dirname(launcher), 'node.exe'), onPath('node.exe', env)].find(
      (file) => file !== undefined && existsSync(file),
    );
    if (node !== undefined && existsSync(script)) return { file: node, before: [script] };
  }
  return null;
}

export const hasNpm = (env: NodeJS.ProcessEnv = process.env): boolean =>
  onPath('npm.cmd', env) !== undefined;
