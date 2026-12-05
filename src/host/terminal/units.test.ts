import { describe, expect, it } from 'vitest';
import {
  applyEnvLines,
  buildLaunch,
  cleanEnv,
  cmdPrompt,
  msysToWindows,
  POWERSHELL_HOOK,
  splitArgs,
} from './integration';
import { parseMark } from './marks';
import { HEARTBEAT_MS, orphanRoots, parseProcessTable, START_TOLERANCE_MS } from './processes';
import { parseWslList, pickShell, type ShellSpec } from './shells';
import { LocalUrlDetector, normalizeLocalUrl } from './urls';

const shell = (kind: ShellSpec['kind'], extra: Partial<ShellSpec> = {}): ShellSpec => ({
  id: kind,
  kind,
  label: kind,
  path: `C:\\shells\\${kind}.exe`,
  integration: kind !== 'wsl',
  ...extra,
});

describe('shell marks', () => {
  it('parses every mark and refuses unknown or oversized ones', () => {
    expect(parseMark('prompt')).toEqual({ kind: 'prompt' });
    expect(parseMark('input')).toEqual({ kind: 'input' });
    expect(parseMark('exec;git%20status%3B%0Aecho')).toEqual({
      kind: 'exec',
      text: 'git status;\necho',
    });
    expect(parseMark('done;0')).toEqual({ kind: 'done', exitCode: 0 });
    expect(parseMark('done;-1073741510')).toEqual({ kind: 'done', exitCode: -1073741510 });
    expect(parseMark('done;')).toEqual({ kind: 'done', exitCode: null });
    expect(parseMark('done;x')).toEqual({ kind: 'done', exitCode: null });
    expect(parseMark('cwd;C:%5CUsers%5Cme')).toEqual({ kind: 'cwd', path: 'C:\\Users\\me' });
    expect(parseMark('cwdraw;C:\\100%')).toEqual({ kind: 'cwd', path: 'C:\\100%' });
    expect(parseMark('cwd;')).toBeUndefined();
    expect(parseMark('other;1')).toBeUndefined();
    expect(parseMark(`exec;${'a'.repeat(9000)}`)).toBeUndefined();
  });

  it('builds a Command Prompt prompt that keeps the person’s own', () => {
    expect(cmdPrompt(undefined)).toContain('$P$G');
    expect(cmdPrompt('$T$G')).toContain('$T$G');
    // The folder comes before the end of the command, so a finished command reports it.
    expect(cmdPrompt(undefined)).toMatch(/^\$E\]6973;cwdraw;\$P\$E\\\$E\]6973;done;\$E\\/);
    expect(cmdPrompt(undefined).endsWith('$E]6973;input$E\\')).toBe(true);
  });
});

describe('local addresses in output', () => {
  it('normalizes what servers print', () => {
    expect(normalizeLocalUrl('http://localhost:5173/')).toBe('http://localhost:5173/');
    expect(normalizeLocalUrl('http://localhost:5173')).toBe('http://localhost:5173');
    expect(normalizeLocalUrl('http://0.0.0.0:3000,')).toBe('http://localhost:3000');
    expect(normalizeLocalUrl('http://127.0.0.1:8080/app).')).toBe('http://127.0.0.1:8080/app');
    expect(normalizeLocalUrl('http://localhost:99999')).toBeUndefined();
  });

  it('finds local addresses in finished lines, once each', () => {
    const detector = new LocalUrlDetector();
    expect(detector.feedLine('  ➜  Local:   http://localhost:5173/')).toBe(true);
    expect(detector.urls).toEqual(['http://localhost:5173/']);
    expect(detector.feedLine('again http://localhost:5173/ ')).toBe(false);
    expect(detector.feedLine('remote https://example.com:443/ ')).toBe(false);
    expect(detector.urls).toHaveLength(1);
  });

  it('keeps a bounded list', () => {
    const detector = new LocalUrlDetector(3);
    for (let port = 3000; port < 3010; port++) detector.feedLine(`http://localhost:${port}`);
    expect(detector.urls).toEqual([
      'http://localhost:3007',
      'http://localhost:3008',
      'http://localhost:3009',
    ]);
  });
});

describe('leftovers of a crashed host', () => {
  const startedAt = 1_800_000_000_000;
  const aliveAt = startedAt + 10 * 60_000;

  it('ends a recorded shell only when its start time matches', () => {
    const table = [
      { pid: 100, parentPid: 1, createdAt: startedAt + 200 },
      { pid: 200, parentPid: 1, createdAt: startedAt + 3_600_000 },
    ];
    const state = {
      entries: [
        { pid: 100, startedAt },
        { pid: 200, startedAt },
      ],
      aliveAt,
    };
    expect(orphanRoots(state, table)).toEqual([100]);
  });

  it('ends what a gone shell left behind, created while that run was alive, and nothing under a reused PID', () => {
    const table = [
      { pid: 301, parentPid: 300, createdAt: startedAt + 60_000 },
      { pid: 302, parentPid: 300, createdAt: aliveAt + HEARTBEAT_MS + START_TOLERANCE_MS + 1 },
      { pid: 303, parentPid: 300, createdAt: startedAt - START_TOLERANCE_MS - 1 },
      { pid: 400, parentPid: 1, createdAt: startedAt + 99_999_999 },
      { pid: 401, parentPid: 400, createdAt: startedAt + 60_000 },
    ];
    const state = {
      entries: [
        { pid: 300, startedAt },
        { pid: 400, startedAt },
      ],
      aliveAt,
    };
    expect(orphanRoots(state, table)).toEqual([301]);
  });

  it('reads the process table', () => {
    expect(
      parseProcessTable('4 0 1700000000000\r\n\r\nbad line\r\n12 4 1700000000500\r\n'),
    ).toEqual([
      { pid: 4, parentPid: 0, createdAt: 1_700_000_000_000 },
      { pid: 12, parentPid: 4, createdAt: 1_700_000_000_500 },
    ]);
  });
});

describe('shells', () => {
  it('reads the WSL distribution list in UTF-16', () => {
    const output = Buffer.from('Ubuntu-24.04\r\ndocker-desktop\r\n\r\n', 'utf16le');
    expect(parseWslList(output)).toEqual(['Ubuntu-24.04', 'docker-desktop']);
    expect(parseWslList(Buffer.from('Debian\n'))).toEqual(['Debian']);
  });

  it('picks the requested shell, else the setting, else the first one found', () => {
    const shells = [shell('pwsh'), shell('cmd'), shell('gitbash')];
    expect(pickShell(shells, undefined, '')?.id).toBe('pwsh');
    expect(pickShell(shells, undefined, 'gitbash')?.id).toBe('gitbash');
    expect(pickShell(shells, undefined, 'removed')?.id).toBe('pwsh');
    expect(pickShell(shells, 'cmd', 'gitbash')?.id).toBe('cmd');
    expect(pickShell(shells, 'wsl:Ubuntu', '')).toBeUndefined();
    expect(pickShell([], undefined, '')).toBeUndefined();
  });
});

describe('launching shells', () => {
  it('splits extra arguments with quotes', () => {
    expect(splitArgs('-NoProfile  -ExecutionPolicy "Remote Signed" ""')).toEqual([
      '-NoProfile',
      '-ExecutionPolicy',
      'Remote Signed',
      '',
    ]);
    expect(splitArgs('')).toEqual([]);
  });

  it('keeps internal variables out and applies the person’s additions', () => {
    const env = cleanEnv({
      Path: 'C:\\bin',
      ELECTRON_RUN_AS_NODE: '1',
      COMPLOT_DATA_DIR: 'x',
      NODE_CHANNEL_FD: '3',
      HOME: undefined,
    });
    expect(env).toEqual({ Path: 'C:\\bin' });
    applyEnvLines(
      env,
      '# comment\nPATH=C:\\tools;%PATH%\nFOO = bar\nCOMPLOT_X=1\n=bad\nELECTRON_NO_ASAR=1\n9BAD=1',
    );
    expect(env).toEqual({ PATH: 'C:\\tools;C:\\bin', FOO: 'bar' });
  });

  it('injects the PowerShell hook unless the person’s own arguments run a command', () => {
    const base = {
      extraArgs: [] as string[],
      env: { Path: 'C:\\bin' },
      bashHookFile: 'C:\\d\\hook.sh',
    };
    const plain = buildLaunch(shell('powershell'), base);
    expect(plain.integration).toBe(true);
    expect(plain.args.slice(0, 3)).toEqual(['-NoLogo', '-NoExit', '-EncodedCommand']);
    expect(Buffer.from(plain.args[3] ?? '', 'base64').toString('utf16le')).toBe(POWERSHELL_HOOK);
    expect(plain.env.TERM_PROGRAM).toBe('Complot');
    const own = buildLaunch(shell('pwsh'), { ...base, extraArgs: ['-Command', 'Get-Date'] });
    expect(own).toMatchObject({ args: ['-Command', 'Get-Date'], integration: false });
  });

  it('starts Git Bash with the hook file, Command Prompt with the marked prompt, WSL plainly', () => {
    const base = {
      extraArgs: [] as string[],
      env: {},
      bashHookFile: 'C:\\data\\terminal\\hook.sh',
    };
    const bash = buildLaunch(shell('gitbash', { gitRoot: 'C:\\Git' }), base);
    expect(bash.args).toEqual(['--init-file', 'C:/data/terminal/hook.sh', '-i']);
    expect(bash.env.CHERE_INVOKING).toBe('1');
    const cmd = buildLaunch(shell('cmd'), { ...base, env: { prompt: '$T$G' } });
    expect(cmd.env.PROMPT).toContain('$T$G');
    expect(cmd.env.prompt).toBeUndefined();
    const wsl = buildLaunch(shell('wsl', { id: 'wsl:Ubuntu', distro: 'Ubuntu' }), base);
    expect(wsl).toMatchObject({ args: ['-d', 'Ubuntu'], integration: false });
  });

  it('maps Git Bash paths back to Windows paths', () => {
    expect(msysToWindows('/c/Users/me/src', 'C:\\Git')).toBe('C:\\Users\\me\\src');
    expect(msysToWindows('/d', 'C:\\Git')).toBe('D:\\');
    expect(msysToWindows('/usr/bin', 'C:\\Git')).toBe('C:\\Git\\usr\\bin');
    expect(msysToWindows('/tmp/x/y', 'C:\\Git', 'C:\\Users\\me\\Temp')).toBe(
      'C:\\Users\\me\\Temp\\x\\y',
    );
    expect(msysToWindows('/tmp', 'C:\\Git', 'C:\\Temp')).toBe('C:\\Temp');
    expect(msysToWindows('//server/share/dir', 'C:\\Git')).toBe('\\\\server\\share\\dir');
  });
});

describe('loading node-pty in a packaged app', () => {
  it('takes the unpacked copy beside app.asar when there is one', async () => {
    const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const { unpackedPtyEntry } = await import('./service');
    const resources = mkdtempSync(join(tmpdir(), 'complot-resources-'));
    try {
      const inside = join(resources, 'app.asar', 'node_modules', 'node-pty', 'lib', 'index.js');
      expect(unpackedPtyEntry(inside)).toBeNull();
      const real = join(resources, 'app.asar.unpacked', 'node_modules', 'node-pty', 'lib');
      mkdirSync(real, { recursive: true });
      writeFileSync(join(real, 'index.js'), '');
      expect(unpackedPtyEntry(inside)).toBe(pathToFileURL(join(real, 'index.js')).href);
      expect(
        unpackedPtyEntry(join(resources, 'node_modules', 'node-pty', 'lib', 'index.js')),
      ).toBeNull();
      expect(unpackedPtyEntry()).toBeNull();
    } finally {
      rmSync(resources, { recursive: true, force: true });
    }
  });
});
