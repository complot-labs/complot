/**
 * Stand-ins for the coding tools' updates: `.cmd` scripts that print a version for `--version`
 * and, for `update`, behave the way a real update can (clean, in steps, asking for administrator
 * rights, finding its file locked, asking a question, hanging, starting console programs of its
 * own, finding no network, finding its package manager missing). A loopback feed names the newer
 * version. No real tool is read or updated, nothing is downloaded and nothing leaves this
 * computer. Used by the runner's tests, the smoke test and the pictures.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

export type StandInKind =
  | 'clean'
  | 'steps'
  | 'elevation'
  | 'locked'
  | 'question'
  | 'hang'
  | 'children'
  | 'network'
  | 'missing';

export const STAND_IN_KINDS: readonly StandInKind[] = [
  'clean',
  'steps',
  'elevation',
  'locked',
  'question',
  'hang',
  'children',
  'network',
  'missing',
];

export interface StandInTool {
  readonly kind: StandInKind;
  /** The script: `<tool> --version`, `<tool> update`. */
  readonly path: string;
  /** Where it keeps its version. */
  readonly versionFile: string;
  /** Where it writes how it was called, one line each. */
  readonly callsFile: string;
  /** The file the `locked` stand-in replaces: hold it to make the update fail. */
  readonly target: string;
}

/** What each kind does on `update`; `TO` is the version it installs. */
function body(kind: StandInKind, name: string, to: string): string[] {
  const save = `>"%HERE%${name}.version" echo ${to}`;
  switch (kind) {
    case 'clean':
      return [
        'echo Checking for updates...',
        `echo Installing ${to}`,
        save,
        `echo Updated to ${to}`,
        'exit /b 0',
      ];
    case 'steps':
      return [
        `echo Downloading ${to}`,
        // Two seconds with no amount yet, as a real download starts.
        'ping -n 3 127.0.0.1 >nul',
        // `%%p%%` is the step and a percent sign.
        'for %%p in (12 37 64 88 100) do (',
        '  echo Downloading... %%p%%',
        '  ping -n 2 127.0.0.1 >nul',
        ')',
        save,
        `echo Installed ${to}`,
        'exit /b 0',
      ];
    case 'elevation':
      return [
        `echo Installing ${to}`,
        'echo Error: The requested operation requires elevation. 1>&2',
        'exit /b 740',
      ];
    case 'locked':
      return [
        `echo Replacing ${name}.bin`,
        `copy /y "%HERE%${name}.new" "%HERE%${name}.bin"`,
        'if errorlevel 1 exit /b 1',
        save,
        'exit /b 0',
      ];
    case 'question':
      return [
        `echo A newer version is ready: ${to}`,
        // A prompt with no line end, as a tool waiting at the console writes it.
        '<nul set /p "=Replace the installed version? [y/N] "',
        'ping -n 600 127.0.0.1 >nul',
        'exit /b 1',
      ];
    case 'hang':
      return ['echo Contacting the update server...', 'ping -n 600 127.0.0.1 >nul', 'exit /b 0'];
    case 'children':
      return [
        'echo Starting the installer',
        `powershell.exe -NoProfile -NonInteractive -Command "Write-Output 'Preparing files'"`,
        'cmd.exe /d /c echo Unpacking',
        'ping -n 2 127.0.0.1 >nul',
        'where.exe cmd >nul',
        save,
        `echo Updated to ${to}`,
        'exit /b 0',
      ];
    case 'network':
      return [
        'echo npm error code ENOTFOUND 1>&2',
        'echo npm error syscall getaddrinfo 1>&2',
        'echo npm error errno ENOTFOUND 1>&2',
        'echo npm error network request to https://registry.example.invalid/stand-in failed, reason: getaddrinfo ENOTFOUND registry.example.invalid 1>&2',
        'exit /b 1',
      ];
    case 'missing':
      // Only Windows' own folder on PATH: `npm` is not found, as on a computer without Node.js.
      return [
        'set "PATH=%SystemRoot%\\System32"',
        'npm install -g stand-in@latest',
        'exit /b %errorlevel%',
      ];
  }
}

/**
 * Writes one stand-in into `folder` (created when missing). Its version starts at `from`;
 * a good update leaves `to`.
 */
export function writeStandIn(
  folder: string,
  kind: StandInKind,
  options: { readonly from: string; readonly to: string; readonly name?: string },
): StandInTool {
  mkdirSync(folder, { recursive: true });
  const name = options.name ?? kind;
  const path = join(folder, `${name}.cmd`);
  const versionFile = join(folder, `${name}.version`);
  const callsFile = join(folder, `${name}.calls.txt`);
  const target = join(folder, `${name}.bin`);
  const lines = [
    '@echo off',
    'setlocal',
    'set "HERE=%~dp0"',
    `>>"%HERE%${name}.calls.txt" echo %*`,
    'if /i "%~1"=="--version" goto version',
    'if /i "%~1"=="update" goto update',
    'exit /b 1',
    // A label, not a block: `exit /b` inside parentheses loses its code under `cmd /c`.
    ':version',
    `type "%HERE%${name}.version"`,
    'exit /b 0',
    ':update',
    ...body(kind, name, options.to),
    '',
  ];
  writeFileSync(path, lines.join('\r\n'));
  writeFileSync(versionFile, `${options.from}\r\n`);
  // A stand-in put in place starts its own record of how it was called.
  writeFileSync(callsFile, '');
  if (kind === 'locked') {
    writeFileSync(target, 'installed');
    writeFileSync(join(folder, `${name}.new`), 'newer');
  }
  return { kind, path, versionFile, callsFile, target };
}

export interface Feed {
  /** The address that answers with this tool's newest version. */
  url(id: string): string;
  /** What was asked, in order. */
  readonly requests: string[];
  close(): Promise<void>;
}

/** A feed on loopback: `/<id>` answers with the newest version of that stand-in, as text. */
export async function startFeed(latest: Readonly<Record<string, string>>): Promise<Feed> {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const id = (request.url ?? '').replace(/^\//, '');
    requests.push(request.url ?? '');
    const version = latest[id];
    if (version === undefined) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end(`${version}\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: (id) => `http://127.0.0.1:${port}/${id}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * Holds a file the way a running program holds its own executable: opened with no sharing, so
 * nothing can replace it until it is let go. Windows only; returns what lets it go.
 */
export async function holdFile(path: string): Promise<() => void> {
  const koffi = (await import('koffi')).default;
  const kernel32 = koffi.load('kernel32.dll');
  const CreateFileW = kernel32.func(
    'void * __stdcall CreateFileW(str16 name, uint32_t access, uint32_t share, void *security, uint32_t disposition, uint32_t flags, void *template)',
  );
  const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *handle)');
  const GENERIC_READ = 0x80000000;
  const OPEN_EXISTING = 3;
  const handle = CreateFileW(path, GENERIC_READ, 0, null, OPEN_EXISTING, 0, null);
  // INVALID_HANDLE_VALUE is -1.
  if (handle === null || koffi.address(handle) === 0xffffffffffffffffn) {
    throw new Error(`could not hold ${path}`);
  }
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    CloseHandle(handle);
  };
}
