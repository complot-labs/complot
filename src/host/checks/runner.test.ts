/**
 * The runner on real processes: a command that passes, fails, hangs and floods, the priority its
 * tree runs at, and that nothing of it shows a window while the system's window events are
 * watched (`scripts/lib/window-watch.ts`).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isConsoleWindow, type SeenWindow, watchWindows } from '../../../scripts/lib/window-watch';
import { checkEnvironment, HEAD_LIMIT, HeadTail, startCheck, TAIL_LIMIT } from './runner';

const node = (script: string): string => `node -e "${script}"`;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('HeadTail', () => {
  it('keeps the start and the end, and says how much of the middle went', () => {
    const buffer = new HeadTail(10, 10);
    buffer.push('0123456789abc');
    for (let index = 0; index < 50; index++) buffer.push('x');
    buffer.push('THE END!!!');
    expect(buffer.head).toBe('0123456789');
    expect(buffer.tail).toBe('THE END!!!');
    expect(buffer.dropped).toBe(3 + 50);
    expect(buffer.text((n) => `[${n}]`)).toBe('0123456789[53]THE END!!!');
  });

  it('is the whole text when nothing was dropped', () => {
    const buffer = new HeadTail(4, 8);
    buffer.push('ab');
    buffer.push('cdef');
    expect(buffer.dropped).toBe(0);
    expect(buffer.text()).toBe('abcdef');
  });
});

describe('checkEnvironment', () => {
  it('drops the app switches and asks for colours', () => {
    const env = checkEnvironment({
      PATH: 'C:\\bin',
      COMPLOT_DATA_DIR: 'x',
      ELECTRON_RUN_AS_NODE: '1',
    });
    expect(env).toEqual({ PATH: 'C:\\bin', FORCE_COLOR: '1' });
  });
});

describe('startCheck', () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'complot-checks-run-'));
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('passes', { timeout: 30_000 }, async () => {
    const run = startCheck(node("console.log('all good')"), { cwd: folder, limitMs: 20_000 });
    const end = await run.ended;
    expect(end).toMatchObject({ how: 'exit', code: 0, error: null });
    expect(run.output.text()).toContain('all good');
  });

  it('fails with its exit code and what it printed on either stream', {
    timeout: 30_000,
  }, async () => {
    const run = startCheck(node("console.log('out');console.error('boom');process.exit(3)"), {
      cwd: folder,
      limitMs: 20_000,
    });
    const end = await run.ended;
    expect(end).toMatchObject({ how: 'exit', code: 3 });
    expect(run.output.text()).toMatch(/out[\s\S]*boom|boom[\s\S]*out/);
  });

  it('runs in the folder it is given', { timeout: 30_000 }, async () => {
    const run = startCheck(node('process.stdout.write(process.cwd())'), {
      cwd: folder,
      limitMs: 20_000,
    });
    await run.ended;
    expect(run.output.text().toLowerCase()).toBe(folder.toLowerCase());
  });

  it.runIf(process.platform === 'win32')(
    'runs its whole tree below normal priority',
    { timeout: 30_000 },
    async () => {
      // `cmd.exe` is the process started; node is its child, started after the priority was set.
      const run = startCheck(node("process.stdout.write(String(require('os').getPriority()))"), {
        cwd: folder,
        limitMs: 20_000,
      });
      await run.ended;
      expect(run.output.text()).toBe('10');
    },
  );

  it('stops one that hangs at its limit, with everything it started', {
    timeout: 30_000,
  }, async () => {
    // Written plain: colours are asked for, and a logged number would come coloured.
    const run = startCheck(
      node('process.stdout.write(String(process.pid));setInterval(()=>{},1000)'),
      {
        cwd: folder,
        limitMs: 2_500,
      },
    );
    const end = await run.ended;
    expect(end.how).toBe('slow');
    expect(end.code).toBeNull();
    const pid = Number(run.output.text().trim());
    expect(pid).toBeGreaterThan(0);
    expect(alive(pid)).toBe(false);
  });

  it('stops on demand', { timeout: 30_000 }, async () => {
    const run = startCheck(node('setInterval(()=>{},1000)'), { cwd: folder, limitMs: 20_000 });
    await new Promise((resolve) => setTimeout(resolve, 500));
    await run.stop();
    expect((await run.ended).how).toBe('stopped');
  });

  it('keeps a flood to its start and its end', { timeout: 60_000 }, async () => {
    // About 5 MB, then a last word.
    const run = startCheck(
      node(
        "const s='x'.repeat(65536);for(let i=0;i<80;i++)process.stdout.write(s);process.stdout.write('LAST')",
      ),
      { cwd: folder, limitMs: 50_000 },
    );
    const end = await run.ended;
    expect(end).toMatchObject({ how: 'exit', code: 0 });
    expect(run.output.head.length).toBe(HEAD_LIMIT);
    expect(run.output.tail.length).toBe(TAIL_LIMIT);
    expect(run.output.tail.endsWith('LAST')).toBe(true);
    expect(run.output.dropped).toBe(80 * 65536 + 4 - HEAD_LIMIT - TAIL_LIMIT);
    expect(run.output.text().length).toBeLessThan(HEAD_LIMIT + TAIL_LIMIT + 100);
  });

  it('ends at once as not started when the folder is not there', { timeout: 30_000 }, async () => {
    const run = startCheck(node('0'), { cwd: join(folder, 'missing'), limitMs: 20_000 });
    const end = await run.ended;
    expect(end.how).toBe('notStarted');
  });
});

/** What the person would have seen: a console's or a console program's window, shown. */
function flashes(seen: readonly SeenWindow[]): SeenWindow[] {
  return seen.filter(
    (window) => isConsoleWindow(window) && (window.visible || window.event === 'show'),
  );
}

const windows = process.platform === 'win32' ? describe : describe.skip;

windows('a check through a package manager launcher', () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'complot-checks-window-'));
    // A stand-in for `pnpm.cmd`: a batch launcher that starts node, which starts another node
    // (through a shell, as a package manager runs a script) and fails the way a check fails.
    writeFileSync(join(folder, 'manager.cmd'), '@echo off\r\nnode "%~dp0parent.cjs" %*\r\n');
    writeFileSync(
      join(folder, 'parent.cjs'),
      [
        "const { execSync } = require('node:child_process');",
        "execSync('node child.cjs', { cwd: __dirname, stdio: 'inherit' });",
        'process.exit(2);',
        '',
      ].join('\n'),
    );
    writeFileSync(join(folder, 'child.cjs'), "process.stderr.write('1');\n");
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it('opens no window', { timeout: 60_000 }, async () => {
    const watch = await watchWindows();
    try {
      expect(await watch.control(), 'the watch sees a window of its own').toBe(true);
      // Named with its folder: a bare name is looked for on PATH only where
      // `NoDefaultCurrentDirectoryInExePath` is set (it is on this computer).
      const run = startCheck('.\\manager.cmd run typecheck', { cwd: folder, limitMs: 30_000 });
      const end = await run.ended;
      await new Promise((resolve) => setTimeout(resolve, 500));
      const seen = watch.stop();
      expect(flashes(seen), JSON.stringify(seen, null, 1)).toEqual([]);
      expect(end).toMatchObject({ how: 'exit', code: 2 });
      expect(run.output.text().trim()).toBe('1');
    } finally {
      watch.stop();
    }
  });
});
