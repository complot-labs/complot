import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { win32 } from 'node:path';
import type { EditorInfo } from '../../shared/files';
import { RpcError } from '../../shared/rpc/errors';
import { cleanEnv } from '../terminal/integration';
import { envValue, onPath } from '../terminal/shells';

/**
 * The code editors installed on this machine (found by their command on PATH
 * or in their standard install folder), and opening a file at a line and
 * column in one of them.
 */

type Env = Readonly<Record<string, string | undefined>>;
type Goto = (file: string, line: number | null, column: number | null) => string[];

interface EditorSpec {
  readonly id: string;
  readonly label: string;
  /** Executables to look for on PATH. */
  readonly commands: readonly string[];
  /** Install locations: [environment variable, ...path parts]. */
  readonly locations: readonly (readonly string[])[];
  /** For a `.cmd` launcher found on PATH: where the program is, relative to it. */
  readonly fromLauncher?: readonly string[];
  readonly goto: Goto;
}

const position = (file: string, line: number | null, column: number | null): string =>
  line === null ? file : `${file}:${line}${column === null ? '' : `:${column}`}`;

const codeGoto: Goto = (file, line, column) =>
  line === null ? [file] : ['--goto', position(file, line, column)];

const jetbrainsGoto: Goto = (file, line, column) => [
  ...(line === null ? [] : ['--line', String(line)]),
  ...(column === null || line === null ? [] : ['--column', String(column)]),
  file,
];

const JETBRAINS: readonly [string, string, string][] = [
  ['intellij', 'IntelliJ IDEA', 'idea64.exe'],
  ['webstorm', 'WebStorm', 'webstorm64.exe'],
  ['pycharm', 'PyCharm', 'pycharm64.exe'],
  ['rider', 'Rider', 'rider64.exe'],
  ['goland', 'GoLand', 'goland64.exe'],
  ['clion', 'CLion', 'clion64.exe'],
  ['phpstorm', 'PhpStorm', 'phpstorm64.exe'],
  ['rubymine', 'RubyMine', 'rubymine64.exe'],
  ['rustrover', 'RustRover', 'rustrover64.exe'],
];

const SPECS: readonly EditorSpec[] = [
  {
    id: 'vscode',
    label: 'Visual Studio Code',
    commands: ['code.cmd'],
    locations: [
      ['LOCALAPPDATA', 'Programs', 'Microsoft VS Code', 'Code.exe'],
      ['ProgramFiles', 'Microsoft VS Code', 'Code.exe'],
    ],
    fromLauncher: ['..', 'Code.exe'],
    goto: codeGoto,
  },
  {
    id: 'cursor',
    label: 'Cursor',
    commands: ['cursor.cmd'],
    locations: [['LOCALAPPDATA', 'Programs', 'cursor', 'Cursor.exe']],
    fromLauncher: ['..', '..', '..', 'Cursor.exe'],
    goto: codeGoto,
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    commands: ['windsurf.cmd'],
    locations: [['LOCALAPPDATA', 'Programs', 'Windsurf', 'Windsurf.exe']],
    fromLauncher: ['..', '..', '..', 'Windsurf.exe'],
    goto: codeGoto,
  },
  {
    id: 'zed',
    label: 'Zed',
    commands: ['zed.exe'],
    locations: [['LOCALAPPDATA', 'Programs', 'Zed', 'Zed.exe']],
    goto: (file, line, column) => [position(file, line, column)],
  },
  {
    id: 'vscode-insiders',
    label: 'Visual Studio Code - Insiders',
    commands: ['code-insiders.cmd'],
    locations: [
      ['LOCALAPPDATA', 'Programs', 'Microsoft VS Code Insiders', 'Code - Insiders.exe'],
      ['ProgramFiles', 'Microsoft VS Code Insiders', 'Code - Insiders.exe'],
    ],
    fromLauncher: ['..', 'Code - Insiders.exe'],
    goto: codeGoto,
  },
  ...JETBRAINS.map(
    ([id, label, exe]): EditorSpec => ({
      id,
      label,
      commands: [exe],
      locations: [['LOCALAPPDATA', 'Programs', label, 'bin', exe]],
      goto: jetbrainsGoto,
    }),
  ),
  {
    id: 'sublime',
    label: 'Sublime Text',
    commands: ['subl.exe'],
    locations: [
      ['ProgramFiles', 'Sublime Text', 'subl.exe'],
      ['ProgramFiles', 'Sublime Text 3', 'subl.exe'],
    ],
    goto: (file, line, column) => [position(file, line, column)],
  },
  {
    id: 'notepadpp',
    label: 'Notepad++',
    commands: ['notepad++.exe'],
    locations: [
      ['ProgramFiles', 'Notepad++', 'notepad++.exe'],
      ['ProgramFiles(x86)', 'Notepad++', 'notepad++.exe'],
    ],
    goto: (file, line, column) => [
      ...(line === null ? [] : [`-n${line}`]),
      ...(column === null || line === null ? [] : [`-c${column}`]),
      file,
    ],
  },
];

export interface FoundEditor extends EditorInfo {
  readonly goto: Goto;
}

/** JetBrains IDEs installed per version under Program Files: `<label> <version>\bin\<exe>`. */
function jetbrainsInProgramFiles(env: Env, label: string, exe: string): string | undefined {
  const base = envValue(env, 'ProgramFiles');
  if (base === undefined) return undefined;
  const folder = win32.join(base, 'JetBrains');
  let names: string[];
  try {
    names = readdirSync(folder);
  } catch {
    return undefined;
  }
  const matching = names
    .filter((name) => name.toLowerCase().startsWith(label.toLowerCase()))
    .sort()
    .reverse();
  for (const name of matching) {
    const candidate = win32.join(folder, name, 'bin', exe);
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

function visualStudio(env: Env): Promise<string | undefined> {
  const base = envValue(env, 'ProgramFiles(x86)');
  if (base === undefined) return Promise.resolve(undefined);
  const vswhere = win32.join(base, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (!existsSync(vswhere)) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    execFile(
      vswhere,
      ['-latest', '-property', 'productPath'],
      { windowsHide: true, timeout: 5000, encoding: 'utf8' },
      (error, stdout) => {
        const path = stdout.trim().split(/\r?\n/)[0] ?? '';
        resolve(error || path === '' || !existsSync(path) ? undefined : path);
      },
    );
  });
}

function locate(spec: EditorSpec, env: Env): string | undefined {
  for (const [variable, ...parts] of spec.locations) {
    const base = variable === undefined ? undefined : envValue(env, variable);
    if (base === undefined) continue;
    const candidate = win32.join(base, ...parts);
    if (existsSync(candidate)) return candidate;
  }
  for (const command of spec.commands) {
    const found = onPath(command, env);
    if (found === undefined) continue;
    if (found.toLowerCase().endsWith('.cmd') && spec.fromLauncher !== undefined) {
      const program = win32.resolve(win32.dirname(found), ...spec.fromLauncher);
      if (existsSync(program)) return program;
    }
    return found;
  }
  const jetbrains = JETBRAINS.find(([id]) => id === spec.id);
  if (jetbrains !== undefined) return jetbrainsInProgramFiles(env, jetbrains[1], jetbrains[2]);
  return undefined;
}

export async function detectEditors(env: Env = process.env): Promise<FoundEditor[]> {
  const found: FoundEditor[] = [];
  for (const spec of SPECS) {
    const path = locate(spec, env);
    if (path !== undefined) found.push({ id: spec.id, label: spec.label, path, goto: spec.goto });
  }
  const devenv = await visualStudio(env);
  if (devenv !== undefined) {
    found.push({
      id: 'visualstudio',
      label: 'Visual Studio',
      path: devenv,
      goto: (file) => ['/Edit', file],
    });
  }
  return found;
}

/** Quotes one argument for `cmd.exe /s /c`. Refuses what cmd would expand. */
export function cmdArgument(value: string): string {
  if (/["%\r\n]/.test(value)) {
    throw new RpcError(
      'files.unsupported_name',
      'This path cannot be passed to the editor launcher',
      {
        path: value,
      },
    );
  }
  return `"${value}"`;
}

/** Starts the editor on its own; it keeps running whatever happens to the app. */
export function launchEditor(
  editor: FoundEditor,
  file: string,
  line: number | null,
  column: number | null,
): void {
  const args = editor.goto(file, line, column);
  const env = cleanEnv(process.env);
  const options = { detached: true, stdio: 'ignore' as const, windowsHide: false, env };
  const lower = editor.path.toLowerCase();
  const child =
    lower.endsWith('.cmd') || lower.endsWith('.bat')
      ? spawn(
          envValue(process.env, 'ComSpec') ?? 'cmd.exe',
          ['/d', '/s', '/c', `"${[editor.path, ...args].map(cmdArgument).join(' ')}"`],
          { ...options, windowsVerbatimArguments: true, windowsHide: true },
        )
      : spawn(editor.path, args, options);
  child.on('error', () => undefined);
  child.unref();
}
