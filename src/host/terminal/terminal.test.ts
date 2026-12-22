import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Terminal } from '@xterm/headless';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import type { TerminalDomain, TerminalInfo, TerminalOutput } from '../../shared/terminal';
import { BusyTracker } from '../kernel/busy';
import { cleanOrphans, processTable } from './processes';
import { TerminalService } from './service';
import { MAX_CHUNK, PEER_HIGH, STALE_PEER_MS } from './session';
import { detectShells } from './shells';

/**
 * End to end against real Windows shells through ConPTY. Every test ends the
 * shells it started (by PID tree) and checks nothing is left.
 */

const silent: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => silent,
};

type Events = TerminalDomain['events'];
type Emitted = { [E in keyof Events]: { event: E; payload: Events[E] } }[keyof Events];

interface Harness {
  readonly service: TerminalService;
  readonly busy: BusyTracker;
  readonly events: Emitted[];
  readonly dir: string;
  output(id: string): string;
  info(id: string): TerminalInfo;
  /** Starts a shell, attaches the harness's window to it and waits for its first prompt. */
  open(params?: { cols?: number; rows?: number }): Promise<TerminalInfo>;
}

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function harness(
  settings: { shell?: string; env?: string } = {},
  prepare?: (dataDir: string) => void,
): Harness {
  const dir = mkdtempSync(join(tmpdir(), 'complot-terminal-'));
  prepare?.(dir);
  const events: Emitted[] = [];
  const busy = new BusyTracker();
  const service = new TerminalService({
    dataDir: dir,
    log: silent,
    busy,
    settings: {
      shell: () => settings.shell ?? 'powershell',
      shellArgs: () => '',
      env: () => settings.env ?? '',
      scrollback: () => 1000,
    },
    emit: (event, payload) => {
      events.push({ event, payload } as Emitted);
      if (event === 'output') {
        const chunk = payload as TerminalOutput;
        queueMicrotask(() => service.ack(chunk.id, 'test', chunk.seq));
      }
    },
  });
  cleanup.push(async () => {
    const pids = service.list().map((info) => info.pid);
    await service.stop();
    for (const pid of pids) expect(alive(pid)).toBe(false);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  return {
    service,
    busy,
    events,
    dir,
    output: (id) =>
      events
        .filter((e): e is Extract<Emitted, { event: 'output' }> => e.event === 'output')
        .filter((e) => e.payload.id === id)
        .map((e) => e.payload.data)
        .join(''),
    info: (id) => service.get(id),
    open: async (params = {}) => {
      const info = await service.create({ cwd: dir, ...params });
      await service.attach(info.id, 'test');
      await waitFor(
        () => service.get(info.id).integration && service.get(info.id).currentCwd !== null,
        20_000,
        'the first prompt',
      );
      await new Promise((resolve) => setTimeout(resolve, 150));
      return service.get(info.id);
    },
  };
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(
  check: () => boolean,
  timeoutMs = 15_000,
  what = 'condition',
): Promise<void> {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function run(h: Harness, id: string, command: string): Promise<TerminalInfo> {
  const before = h.info(id).lastCommand?.endedAt ?? 0;
  h.service.write(id, `${command}\r`);
  await waitFor(
    () => (h.info(id).lastCommand?.endedAt ?? 0) > before,
    20_000,
    `"${command}" to finish`,
  );
  return h.info(id);
}

describe('terminal sessions (real shells)', () => {
  it('round-trips input and output, reports cwd, commands and exit codes, and holds busy only while a command runs', async () => {
    const h = harness();
    const created = await h.open({ cols: 100, rows: 30 });
    expect(created.status).toBe('running');
    expect(h.info(created.id).currentCwd?.toLowerCase()).toBe(h.dir.toLowerCase());
    expect(h.busy.count).toBe(0);

    const ok = await run(h, created.id, 'Write-Output ("round" + "-trip")');
    expect(h.output(created.id)).toContain('round-trip');
    expect(ok.lastCommand?.text).toBe('Write-Output ("round" + "-trip")');
    expect(ok.lastCommand?.exitCode).toBe(0);

    const failed = await run(h, created.id, 'cmd /c exit 7');
    expect(failed.lastCommand?.exitCode).toBe(7);

    h.service.write(created.id, 'Start-Sleep -Milliseconds 1500\r');
    await waitFor(() => h.info(created.id).command !== null, 10_000, 'the command to start');
    expect(h.busy.count).toBe(1);
    await waitFor(() => h.info(created.id).command === null, 10_000, 'the command to end');
    expect(h.busy.count).toBe(0);

    const moved = await run(h, created.id, 'Set-Location ..');
    expect(moved.currentCwd?.toLowerCase()).toBe(join(h.dir, '..').toLowerCase());
  }, 60_000);

  it('applies a size once: repeated sizes are not sent again', async () => {
    const h = harness();
    const { id } = await h.open({ cols: 80, rows: 24 });
    const changes = () => h.events.filter((e) => e.event === 'changed').length;
    expect(h.service.resize(id, 80, 24)).toEqual({ cols: 80, rows: 24 });
    const before = changes();
    expect(h.service.resize(id, 120, 40)).toEqual({ cols: 120, rows: 40 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const after = changes();
    expect(after).toBe(before + 1);
    h.service.resize(id, 120, 40);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(changes()).toBe(after);
    const shown = await run(h, id, '$Host.UI.RawUI.WindowSize.Width');
    expect(shown.cols).toBe(120);
    expect(h.output(id)).toMatch(/\b120\b/);
  }, 60_000);

  it('gives a reattaching window one snapshot that matches the stream position', async () => {
    const h = harness();
    const { id } = await h.open();
    await run(h, id, 'Write-Output ("first" + "-marker")');
    const one = await h.service.attach(id, 'window:1');
    expect(one.seq).toBe(h.service.session(id)?.seq);
    await run(h, id, 'Write-Output ("second" + "-marker")');
    h.service.detach(id, 'window:1');
    const two = await h.service.attach(id, 'window:2');

    // The snapshot alone restores the screen in a fresh emulator.
    const view = new Terminal({ cols: two.info.cols, rows: two.info.rows, allowProposedApi: true });
    await new Promise<void>((resolve) => view.write(two.snapshot, resolve));
    const lines: string[] = [];
    for (let y = 0; y < view.buffer.active.length; y++) {
      lines.push(view.buffer.active.getLine(y)?.translateToString(true) ?? '');
    }
    const text = lines.join('\n');
    expect(text).toContain('first-marker');
    expect(text).toContain('second-marker');
    view.dispose();

    // Live output after the snapshot continues exactly where it ended.
    const mark = h.events.length;
    await run(h, id, 'Write-Output ("third" + "-marker")');
    const live = h.events
      .slice(mark)
      .filter((e): e is Extract<Emitted, { event: 'output' }> => e.event === 'output')
      .map((e) => e.payload);
    expect(live.length).toBeGreaterThan(0);
    expect(
      (live[0] as TerminalOutput).seq - (live[0] as TerminalOutput).data.length,
    ).toBeGreaterThanOrEqual(two.seq);
    expect(live.map((chunk) => chunk.data).join('')).toContain('third-marker');
  }, 60_000);

  /** The highest sequence number sent to windows for a terminal. */
  const sentTo = (h: ReturnType<typeof harness>, id: string) => (): number =>
    h.events
      .filter(
        (e): e is Extract<Emitted, { event: 'output' }> =>
          e.event === 'output' && e.payload.id === id,
      )
      .reduce((max, e) => Math.max(max, e.payload.seq), 0);

  // 800 KB: enough to cross the high-water mark with room, small enough for a busy machine.
  const FLOOD = '[Console]::Out.Write((("y" * 99) + "`n") * 8000)\r';

  it('pauses a flood for a window that falls behind, with bounded pending output, and resumes on ack', async () => {
    const h = harness();
    const { id } = await h.open();
    h.service.detach(id, 'test');
    await h.service.attach(id, 'slow');
    const session = h.service.session(id);
    const start = session?.seq ?? 0;
    const sent = sentTo(h, id);
    // The window had nothing to acknowledge for longer than the stale wait: that alone
    // must not count against it once the flood starts.
    await new Promise((resolve) => setTimeout(resolve, STALE_PEER_MS + 500));
    h.service.write(id, FLOOD);
    // Generous: on a loaded machine the console host renders the burst slowly.
    await waitFor(() => session?.paused === true, 90_000, 'the shell to be paused');
    const atPause = sent();
    // Longer than one stale check.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    // Nothing more is sent while the window has not caught up, and the shell is held.
    expect(session?.paused).toBe(true);
    expect(sent() - atPause).toBeLessThanOrEqual(MAX_CHUNK * 2);
    expect(atPause - start).toBeLessThanOrEqual(PEER_HIGH + MAX_CHUNK * 4);
    expect((session?.seq ?? 0) - atPause).toBeLessThanOrEqual(MAX_CHUNK * 4);

    // Once the window reads again, everything arrives.
    const pump = setInterval(() => h.service.ack(id, 'slow', sent()), 5);
    cleanup.push(() => clearInterval(pump));
    await waitFor(() => (h.info(id).lastCommand?.endedAt ?? 0) > 0, 150_000, 'the flood to end');
    await waitFor(() => sent() - start > 760_000, 60_000, 'the rest of the flood to arrive');
    clearInterval(pump);
    expect(session?.paused).toBe(false);
  }, 300_000);

  it('stops waiting for a window that does not read, and keeps sending to it', async () => {
    const h = harness();
    const { id } = await h.open();
    h.service.detach(id, 'test');
    await h.service.attach(id, 'stalled');
    const session = h.service.session(id);
    const start = session?.seq ?? 0;
    const sent = sentTo(h, id);
    h.service.write(id, FLOOD);
    await waitFor(() => session?.paused === true, 90_000, 'the shell to be paused');
    const atPause = sent();
    // The window never acknowledges: after the stale wait the shell runs on without it,
    // and the window is still sent everything, so it is whole when it reads again.
    await waitFor(
      () => session?.paused === false,
      STALE_PEER_MS + 20_000,
      'the shell to be released',
    );
    await waitFor(() => (h.info(id).lastCommand?.endedAt ?? 0) > 0, 150_000, 'the flood to end');
    await waitFor(() => sent() - start > 760_000, 60_000, 'the rest of the flood to arrive');
    expect(sent()).toBeGreaterThan(atPause);
    // Reading again puts it back under flow control: a second flood is held for it.
    h.service.ack(id, 'stalled', sent());
    const before = sent();
    h.service.write(id, FLOOD);
    await waitFor(() => session?.paused === true, 90_000, 'the shell to be paused again');
    expect(sent() - before).toBeLessThanOrEqual(PEER_HIGH + MAX_CHUNK * 4);
    const pump = setInterval(() => h.service.ack(id, 'stalled', sent()), 5);
    cleanup.push(() => clearInterval(pump));
    await waitFor(() => session?.paused === false, 60_000, 'the shell to resume');
    clearInterval(pump);
  }, 400_000);

  it('kills the whole process tree', async () => {
    const h = harness();
    const { id, pid } = await h.open();
    h.service.write(id, 'ping -n 60 127.0.0.1\r');
    await waitFor(() => h.info(id).command !== null, 10_000, 'ping to start');
    let child: number | undefined;
    for (let attempt = 0; attempt < 10 && child === undefined; attempt++) {
      child = (await processTable()).find((row) => row.parentPid === pid)?.pid;
    }
    expect(child).toBeDefined();
    await h.service.kill(id);
    expect(h.info(id).status).toBe('exited');
    expect(alive(pid)).toBe(false);
    expect(alive(child as number)).toBe(false);
    expect(h.busy.count).toBe(0);
    expect(h.events.some((e) => e.event === 'exited' && e.payload.id === id)).toBe(true);
  }, 60_000);

  it('reports the shell exit code and keeps the exited session until it is closed', async () => {
    const h = harness();
    const { id } = await h.open();
    h.service.write(id, 'exit 3\r');
    await waitFor(() => h.info(id).status === 'exited', 15_000, 'the shell to exit');
    expect(h.info(id).exitCode).toBe(3);
    await h.service.close(id);
    expect(h.service.list()).toHaveLength(0);
    expect(h.events.some((e) => e.event === 'removed' && e.payload.id === id)).toBe(true);
  }, 60_000);

  it('marks commands in Command Prompt through its prompt', async () => {
    const h = harness({ shell: 'cmd' });
    const { id } = await h.open();
    const after = await run(h, id, 'echo cmd-works');
    expect(h.output(id)).toContain('cmd-works');
    expect(after.lastCommand?.text).toBe('echo cmd-works');
    expect(after.lastCommand?.exitCode).toBeNull();
  }, 60_000);

  it('marks commands, cwd and exit codes in Git Bash', async () => {
    const shells = await detectShells();
    if (!shells.some((shell) => shell.kind === 'gitbash')) return;
    const h = harness({ shell: 'gitbash' });
    const { id } = await h.open();
    expect(h.info(id).currentCwd?.toLowerCase()).toBe(h.dir.toLowerCase());
    const failed = await run(h, id, 'false');
    expect(failed.lastCommand?.exitCode).toBe(1);
    expect(failed.lastCommand?.text).toBe('false');
    const moved = await run(h, id, 'cd ..');
    expect(moved.currentCwd?.toLowerCase()).toBe(join(h.dir, '..').toLowerCase());
  }, 60_000);

  it('runs a project script as a task and finds the local server address it prints', async () => {
    const h = harness();
    writeFileSync(
      join(h.dir, 'package.json'),
      JSON.stringify({
        scripts: { serve: 'node -e "console.log(\'ready on http://localhost:5199/ now\')"' },
      }),
    );
    const scripts = await h.service.scripts(h.dir);
    expect(scripts.map((script) => script.name)).toEqual(['serve']);
    const info = await h.service.runScript({ root: h.dir, name: 'serve' });
    expect(info.kind).toBe('task');
    expect(info.title).toBe('serve');
    await waitFor(
      () => (h.info(info.id).lastCommand?.endedAt ?? 0) > 0,
      60_000,
      'the script to finish',
    );
    expect(h.info(info.id).lastCommand?.exitCode).toBe(0);
    expect(h.info(info.id).urls).toEqual(['http://localhost:5199/']);
  }, 90_000);

  it('reads a command line wider than the rows, in a shell that does not report it', async () => {
    const h = harness({ shell: 'cmd' });
    const { id } = await h.open({ cols: 30, rows: 20 });
    const command = 'ping -n 60 127.0.0.1 -w 4000 -l 32 -i 128 -4';
    h.service.write(id, `${command}\r`);
    await waitFor(() => (h.info(id).command?.text ?? null) !== null, 10_000, 'the command');
    expect(h.info(id).command?.text).toBe(command);
  }, 60_000);

  it('takes local addresses from output, never from the command line being typed', async () => {
    const h = harness();
    const { id } = await h.open({ cols: 100, rows: 30 });
    // Key by key, as a person types: the shell redraws the line after each key.
    for (const key of 'Write-Output "http://localhost:5198/ok"') {
      h.service.write(id, key);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(h.info(id).urls).toEqual([]);
    await run(h, id, '');
    expect(h.info(id).urls).toEqual(['http://localhost:5198/ok']);
  }, 60_000);

  it('passes environment additions from the setting and keeps internal variables out', async () => {
    const h = harness({ env: 'COMPLOT_SHOULD_NOT_PASS=1\nGREETING_FOR_TEST=hello-env' });
    process.env.ELECTRON_RUN_AS_NODE = '1';
    cleanup.push(() => {
      delete process.env.ELECTRON_RUN_AS_NODE;
    });
    const { id } = await h.open();
    await run(
      h,
      id,
      'Write-Output ("[" + $env:GREETING_FOR_TEST + "|" + $env:ELECTRON_RUN_AS_NODE + "|" + $env:COMPLOT_SHOULD_NOT_PASS + "]")',
    );
    expect(h.output(id)).toContain('[hello-env||]');
  }, 60_000);
});

describe('leftovers of a crashed host', () => {
  it('ends what the previous run recorded, never a shell of this run', async () => {
    const startedAt = Date.now();
    const leftover = spawn('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep 60'], {
      windowsHide: true,
    });
    cleanup.push(() => {
      leftover.kill();
    });
    const leftoverPid = leftover.pid as number;
    const h = harness({}, (dataDir) => {
      mkdirSync(join(dataDir, 'terminal'), { recursive: true });
      writeFileSync(
        join(dataDir, 'terminal', 'pids.json'),
        JSON.stringify({ entries: [{ pid: leftoverPid, startedAt }], aliveAt: Date.now() }),
      );
    });
    const { pid } = await h.open();
    expect(await h.service.cleanLeftovers()).toEqual([leftoverPid]);
    await waitFor(() => !alive(leftoverPid), 5000, 'the leftover to end');
    expect(alive(pid)).toBe(true);
    expect(await h.service.cleanLeftovers()).toEqual([]);
  }, 60_000);

  it('ends a recorded process whose start time matches, and nothing else', async () => {
    const startedAt = Date.now();
    const ours = spawn('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep 60'], {
      windowsHide: true,
    });
    const other = spawn('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep 60'], {
      windowsHide: true,
    });
    cleanup.push(() => {
      ours.kill();
      other.kill();
    });
    const oursPid = ours.pid as number;
    const otherPid = other.pid as number;
    await new Promise((resolve) => setTimeout(resolve, 500));
    const ended = await cleanOrphans(
      {
        entries: [
          { pid: oursPid, startedAt },
          // A PID recorded an hour ago now belongs to another process: it must survive.
          { pid: otherPid, startedAt: startedAt - 3_600_000 },
        ],
        aliveAt: Date.now(),
      },
      silent,
    );
    expect(ended).toEqual([oursPid]);
    await waitFor(() => !alive(oursPid), 5000, 'the recorded process to end');
    expect(alive(otherPid)).toBe(true);
  }, 60_000);
});
