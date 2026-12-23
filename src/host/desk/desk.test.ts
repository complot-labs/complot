import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DESK_LIMITS, type DeskTerminal } from '../../shared/desk';
import type { Thread } from '../../shared/sessions';
import { World } from './test-world';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

const world = (): World => new World(cleanup);
const idle = (terminal: DeskTerminal): boolean => terminal.state === 'idle';
const comesBack = (terminal: DeskTerminal): boolean => terminal.resumes && idle(terminal);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The conversation the stand-in said it began or went on with. */
const saidId = (screen: string): string => /ready \w+ (\S+)/.exec(screen)?.[1] ?? 'none';

describe('a tool in a terminal', { timeout: 60_000 }, () => {
  it('answers at once, works, asks, ends, and tells the person as a thread does', async () => {
    const w = world();
    const { id, state, terminalId } = await w.open('claude');
    expect({ state, terminalId }).toEqual({ state: 'starting', terminalId: null });
    expect(await w.until(id, idle)).toMatchObject({ title: 'Claude Code', resumes: false });
    expect(w.busy.count).toBe(0);
    w.type(id, 'long job');
    await w.until(id, (now) => now.state === 'working');
    expect(w.busy.count).toBe(1);
    w.type(id, 'ask me');
    const asks = await w.until(id, (now) => now.state === 'needs');
    expect(asks.title).toBe('ask me');
    expect(w.desk.waits(id)).toBe(true);
    await vi.waitFor(() => expect(w.told).toHaveLength(1));
    expect(w.told[0]).toEqual({
      kind: 'needsYou',
      title: 'ask me',
      body: 'Waiting for you: Which color?',
      target: { kind: 'desk', id },
    });
    expect(w.now(id).unread).toBe(true);
    w.desk.seen(id);
    expect(w.now(id).unread).toBe(false);
    w.look = [id];
    w.type(id, 'fix it');
    await vi.waitFor(() => expect(w.told.at(-1)).toMatchObject({ kind: 'done', body: 'All done' }));
    expect(w.now(id)).toMatchObject({ state: 'idle', unread: false, resumes: true, chats: true });
    w.look = [];
    w.type(id, 'break it');
    await vi.waitFor(() =>
      expect(w.told.at(-1)).toMatchObject({ kind: 'failed', body: 'Failed · No credit' }),
    );
    expect(w.busy.count).toBe(0);
  });

  it('is there asleep after a quit, and wakes in its own conversation', async () => {
    const w = world();
    const { id } = await w.open('claude');
    await w.until(id, idle);
    const said = saidId(await w.screen(id));
    w.type(id, 'first words');
    await w.until(id, comesBack);
    const next = await w.again();
    expect(next.now(id)).toMatchObject({
      state: 'asleep',
      terminalId: null,
      title: 'first words',
      resumes: true,
      chats: true,
    });
    next.desk.wake(id, { cols: 90, rows: 20 });
    await next.until(id, idle);
    expect(await next.screen(id)).toContain(`ready resumed ${said}`);
    // With nothing said since, it is still the same one.
    const third = await next.again();
    expect(third.now(id).resumes).toBe(true);
  });

  it('left clean, wakes with a new conversation and never the one that was left', async () => {
    const w = world();
    const { id } = await w.open('claude');
    await w.until(id, idle);
    w.type(id, 'something old');
    await w.until(id, comesBack);
    w.type(id, '/clear');
    await w.until(id, (now) => !now.resumes);
    const next = await w.again();
    next.desk.wake(id, {});
    await next.until(id, idle);
    expect(await next.screen(id)).toContain('ready new');
  });

  it('learns the id of a tool that gives its own from its log of prompts', async () => {
    const w = world();
    const one = (await w.open('codex')).id;
    const two = (await w.open('codex')).id;
    for (const id of [one, two]) await w.until(id, idle);
    expect(w.now(one).resumes).toBe(false);
    const ids = [saidId(await w.screen(one)), saidId(await w.screen(two))];
    w.type(one, 'in the first');
    await w.until(one, (now) => now.resumes);
    await sleep(4500);
    w.type(two, 'in the second');
    await w.until(two, (now) => now.resumes);
    const next = await w.again();
    for (const [index, id] of [one, two].entries()) {
      next.desk.wake(id, {});
      await next.until(id, idle);
      expect(await next.screen(id)).toContain(`ready resumed ${ids[index]}`);
    }
  });

  it('says it cannot come back when two sent at once and nothing tells them apart', async () => {
    const w = world();
    const one = (await w.open('codex')).id;
    const two = (await w.open('codex')).id;
    for (const id of [one, two]) await w.until(id, idle);
    for (const id of [one, two]) w.type(id, 'at once');
    for (const id of [one, two]) await w.until(id, (now) => now.title === 'at once' && idle(now));
    await sleep(3000);
    expect([one, two].map((id) => w.now(id).resumes)).toEqual([false, false]);
    // A message that goes out alone settles it.
    const own = saidId(await w.screen(one));
    w.type(one, 'alone now');
    await w.until(one, comesBack);
    const next = await w.again();
    next.desk.wake(one, {});
    await next.until(one, idle);
    expect(await next.screen(one)).toContain(`ready resumed ${own}`);
  });

  it('that ends by itself keeps its last screen until it is woken', async () => {
    const w = world();
    const { id } = await w.open('codex');
    const before = (await w.until(id, idle)).terminalId ?? '';
    w.type(id, 'some work');
    await w.until(id, comesBack);
    w.type(id, '/quit');
    const slept = await w.until(id, (now) => now.state === 'asleep');
    expect(slept).toMatchObject({ terminalId: null, resumes: true });
    expect(w.terminal.get(before).status).toBe('exited');
    w.desk.wake(id, {});
    await w.until(id, idle);
    await vi.waitFor(() => expect(() => w.terminal.get(before)).toThrow());
  });

  it('whose conversation is gone says so once, and then starts a new one', async () => {
    const w = world();
    const { id } = await w.open('codex');
    await w.until(id, idle);
    w.type(id, 'to be lost');
    await w.until(id, comesBack);
    const next = await w.again();
    rmSync(join(next.dir, 'home', '.codex', 'sessions'), { recursive: true, force: true });
    next.desk.wake(id, {});
    await next.until(id, (now) => now.state === 'asleep' && !now.resumes);
    next.desk.wake(id, {});
    await next.until(id, idle);
    expect(await next.screen(id)).toContain('ready new');
  });

  it('that serves a page says where, and leaves no process when it is closed', async () => {
    const w = world();
    const { id } = await w.open('claude');
    const { terminalId } = await w.until(id, idle);
    const { pid } = w.terminal.get(terminalId ?? '');
    w.type(id, 'serve it');
    const { serves } = await w.until(id, (now) => now.serves !== null);
    expect(serves?.kind).toBe('web');
    expect((await fetch(serves?.url ?? '')).status).toBe(200);
    await w.desk.close(id);
    const left = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH'], {
      encoding: 'utf8',
    });
    expect(left).not.toContain(String(pid));
  });
});

describe('a shell', { timeout: 60_000 }, () => {
  it('runs its first command, says what it runs and serves, and stops saying it', async () => {
    const w = world();
    writeFileSync(
      join(w.folder, 'serve.mjs'),
      `import { createServer } from 'node:http';
       const s = createServer((q, r) => {
         r.setHeader('content-type', 'text/html');
         r.end('<!doctype html><title>x</title>');
       });
       s.listen(0, '127.0.0.1', () => console.log('Local: http://localhost:' + s.address().port + '/'));
       process.stdin.on('data', () => process.exit(0));`,
    );
    const { id } = await w.open(null, { command: 'node serve.mjs' });
    const serving = await w.until(id, (now) => now.serves !== null);
    expect(serving).toMatchObject({ tool: null, state: 'idle', resumes: false, chats: false });
    await w.until(id, (now) => now.title === 'node serve.mjs');
    w.type(id, '');
    const after = await w.until(id, (now) => now.serves === null);
    expect(after.title).toBe('PowerShell');
    expect(w.told).toEqual([]);
  });

  it('is called by its whole command, wider than its rows too', async () => {
    const w = world();
    const command = 'ping -n 600 127.0.0.1 -w 4000 -l 32 -i 128 -4';
    const { id } = await w.open(null, { command, cols: 24 });
    await w.until(id, (now) => now.title !== 'PowerShell');
    expect(w.now(id).title).toBe(command);
  });

  it('is at rest again when its command is stopped at once', async () => {
    const w = world();
    const { id } = await w.open(null, { command: 'ping -n 600 127.0.0.1' });
    await w.until(id, (now) => now.state === 'working');
    w.terminal.write(w.now(id).terminalId ?? '', '\u0003');
    await w.until(id, (now) => now.state === 'idle');
    expect(w.busy.count).toBe(0);
  });

  it('does not keep the server of another program that its command only wrote about', async () => {
    const w = world();
    const other = createServer((_, answer) => {
      answer.setHeader('content-type', 'text/html');
      answer.end('<!doctype html><title>x</title>');
    });
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve));
    cleanup.push(() => void other.close());
    const url = `http://localhost:${(other.address() as AddressInfo).port}/`;
    writeFileSync(
      join(w.folder, 'says.mjs'),
      `console.log('See ${url}'); setInterval(() => {}, 1000);`,
    );
    const { id } = await w.open(null, { command: 'node says.mjs' });
    await w.until(id, (now) => now.serves !== null);
    await w.until(id, (now) => now.serves === null);
    // Its command still runs: that is work again.
    await w.until(id, (now) => now.state === 'working');
    expect(w.now(id).serves).toBeNull();
  });

  it('is at rest again when its command is stopped with Ctrl+C', async () => {
    const w = world();
    const { id } = await w.open(null, { command: 'ping -n 600 127.0.0.1' });
    await w.until(id, (now) => now.title === 'ping -n 600 127.0.0.1');
    expect(w.now(id).state).toBe('working');
    expect(w.busy.count).toBe(1);
    w.terminal.write(w.now(id).terminalId ?? '', '\u0003');
    await w.until(id, (now) => now.state === 'idle');
    expect(w.busy.count).toBe(0);
    expect(w.now(id).title).toBe('PowerShell');
  });
});

describe('a shell beside another', { timeout: 60_000 }, () => {
  it('opens in that one’s own copy, which stays until the last of them is closed', async () => {
    const w = world();
    const first = await w.open('claude', { worktree: true });
    const { cwd, branch } = await w.until(first.id, idle);
    const { id } = await w.open(null, { beside: first.id });
    const shell = await w.until(id, (now) => now.terminalId !== null);
    expect(shell).toMatchObject({ cwd, branch });
    expect(w.terminal.get(shell.terminalId ?? '').cwd).toBe(cwd);
    expect(await w.desk.close(first.id)).toEqual({ kept: null });
    expect(w.dropped).toEqual([]);
    await w.desk.close(id);
    expect(w.dropped).toEqual([cwd]);
  });

  it('is refused beside one that is not of the project, not there, or whose folder is gone', async () => {
    const w = world();
    await expect(w.open(null, { beside: 'nobody' })).rejects.toMatchObject({
      code: 'desk.not_found',
    });
    const { id } = await w.open(null);
    await w.until(id, (now) => now.terminalId !== null);
    await expect(w.open(null, { beside: id, projectId: 'q' })).rejects.toMatchObject({
      code: 'desk.not_found',
    });
    await expect(w.open(null, { beside: id, worktree: true })).rejects.toMatchObject({
      code: 'desk.not_found',
    });
    const asleep = await w.open('claude', { worktree: true });
    const { cwd } = await w.until(asleep.id, idle);
    const next = await w.again();
    const beside = await next.open(null, { beside: asleep.id });
    expect((await next.until(beside.id, (now) => now.terminalId !== null)).cwd).toBe(cwd);
    const last = await next.again();
    rmSync(cwd, { recursive: true, force: true });
    await expect(last.open(null, { beside: asleep.id })).rejects.toMatchObject({
      code: 'desk.folder_missing',
    });
    expect(last.desk.list()).toHaveLength(3);
  });
});

describe('a tool that is missing', { timeout: 60_000 }, () => {
  it('is installed in the same terminal, seen, and then opened there', async () => {
    const w = world();
    w.installed.delete('codex');
    const mark = join(w.dir, 'installed.txt');
    w.install = `Write-Output 'getting it'; Set-Content -Path '${mark}' -Value yes; Start-Sleep 1`;
    expect(w.desk.tools().find((tool) => tool.id === 'codex')).toMatchObject({
      installed: false,
      install: w.install,
    });
    const { id } = await w.open('codex');
    const first = await w.until(id, (now) => now.terminalId !== null);
    expect(first.state).toBe('starting');
    await vi.waitFor(() => expect(existsSync(mark)).toBe(true), { timeout: 20_000 });
    w.installed.add('codex');
    const second = await w.until(id, idle);
    expect(second.terminalId).not.toBe(first.terminalId);
    expect(await w.screen(id)).toContain('ready new');
    expect(w.tools.at(-1)?.find((tool) => tool.id === 'codex')?.installed).toBe(true);
  });

  it('whose install failed leaves its words on the screen and is not opened', async () => {
    const w = world();
    w.installed.delete('codex');
    w.install = "Write-Output 'no network here'; exit 3";
    const { id } = await w.open('codex');
    const { terminalId } = await w.until(id, (now) => now.terminalId !== null);
    await w.until(id, (now) => now.state === 'asleep');
    expect((await w.terminal.screen(terminalId ?? '')).join('\n')).toContain('no network here');
    expect(w.now(id).resumes).toBe(false);
  });

  it('is opened at once when its program is on the disk, with the look at it still going on', async () => {
    const w = world();
    w.onDisk.add('codex');
    w.looked = new Promise(() => undefined);
    const { id } = await w.open('codex');
    await w.until(id, idle);
    expect(await w.screen(id)).toContain('ready new');
  });

  it('that could not be opened says so, until it is', async () => {
    const w = world();
    w.unreadable = true;
    const { id } = await w.open('codex');
    expect(await w.until(id, (now) => now.state === 'asleep')).toMatchObject({ failed: true });
    w.onDisk.add('codex');
    w.desk.wake(id, {});
    expect((await w.until(id, idle)).failed).toBeUndefined();
  });

  it('is never installed before it was looked for: opening it waits for the look', async () => {
    const w = world();
    const mark = join(w.dir, 'installed.txt');
    w.install = `Set-Content -Path '${mark}' -Value yes`;
    const look = Promise.withResolvers<void>();
    w.looked = look.promise;
    expect(w.desk.tools().find((tool) => tool.id === 'codex')?.installed).toBe(true);
    const { id } = await w.open('codex');
    await sleep(1000);
    expect(w.now(id)).toMatchObject({ state: 'starting', terminalId: null });
    expect(w.terminal.list()).toEqual([]);
    look.resolve();
    await w.until(id, idle);
    expect(await w.screen(id)).toContain('ready new');
    expect(existsSync(mark)).toBe(false);
  });

  it('nor when it could not be looked at', async () => {
    const w = world();
    const mark = join(w.dir, 'installed.txt');
    w.install = `Set-Content -Path '${mark}' -Value yes`;
    w.unreadable = true;
    const { id } = await w.open('codex');
    await w.until(id, (now) => now.state === 'asleep');
    expect(w.terminal.list()).toEqual([]);
    expect(existsSync(mark)).toBe(false);
  });

  it('with nothing that installs it here is refused', async () => {
    const w = world();
    await expect(w.open('grok')).rejects.toMatchObject({ code: 'desk.not_installed' });
    expect(w.desk.list()).toEqual([]);
  });
});

describe('closing', { timeout: 60_000 }, () => {
  it('ends it, keeps what can come back, and brings it back under its own id', async () => {
    const w = world();
    const { id } = await w.open('claude', { worktree: true });
    const { cwd, branch } = await w.until(id, idle);
    expect(branch).toBe('complot/claude-code');
    w.type(id, 'work in a copy');
    await w.until(id, comesBack);
    expect(await w.desk.close(id)).toEqual({ kept: null });
    expect({ removed: w.removed, dropped: w.dropped }).toEqual({ removed: [id], dropped: [cwd] });
    expect(w.terminal.list()).toEqual([]);
    expect(w.desk.closed('p')).toMatchObject([{ id, state: 'asleep', resumes: true }]);
    const next = await w.again();
    expect(next.desk.list()).toEqual([]);
    next.desk.reopen(id, {});
    await next.until(id, idle);
    expect(next.steps).toEqual(['made again']);
    expect(await next.screen(id)).toContain('ready resumed');
    expect(next.desk.closed('p')).toEqual([]);
  });

  it('forgets a shell, and only the last few of the others stay', async () => {
    const w = world();
    const shell = await w.open(null);
    await w.until(shell.id, (now) => now.terminalId !== null);
    await w.desk.close(shell.id);
    expect(w.desk.closed('p')).toEqual([]);
    expect(() => w.desk.reopen(shell.id, {})).toThrow();
    const { id } = await w.open('claude');
    await w.until(id, idle);
    w.type(id, 'x');
    await w.until(id, comesBack);
    const store = w.kept();
    const [one] = store.all();
    if (one === undefined) throw new Error('nothing kept');
    for (let i = 0; i < DESK_LIMITS.closed + 2; i++) {
      store.save({ ...one, id: `c${i}`, conversation: `c-${i}`, closedAt: 1000 + i });
    }
    const next = await w.again();
    await next.desk.close(id);
    expect(next.desk.closed('p').map((closed) => closed.id)).toEqual([id, 'c6', 'c5', 'c4', 'c3']);
    expect(next.kept().all()).toHaveLength(DESK_LIMITS.closed);
  });

  it('takes the terminals of a project that leaves the app', async () => {
    const w = world();
    const { id } = await w.open('claude');
    await w.until(id, idle);
    w.projectGone();
    await vi.waitFor(() => expect(w.terminal.list()).toEqual([]), { timeout: 10_000 });
    expect(w.removed).toEqual([id]);
    expect(w.desk.list()).toEqual([]);
  });
});

describe('chat and back', { timeout: 60_000 }, () => {
  it('ends the terminal before the thread takes the conversation', async () => {
    const w = world();
    const { id } = await w.open('claude', { worktree: true });
    const { cwd } = await w.until(id, idle);
    await expect(w.desk.toChat(id)).rejects.toMatchObject({ code: 'desk.no_chat' });
    w.type(id, 'go on as a chat');
    await w.until(id, (now) => now.chats);
    expect(await w.desk.toChat(id)).toEqual({ threadId: 't9' });
    expect(w.steps).toEqual(['adopt with 0 terminals']);
    expect(w.adopted[0]).toMatchObject({
      providerId: 'claude',
      title: 'go on as a chat',
      copy: { folder: cwd, branch: 'complot/claude-code' },
    });
    expect(w.dropped).toEqual([]);
    expect(w.desk.closed('p')).toEqual([]);
  });

  it('a thread leaves its conversation first, and takes no message while it is out', async () => {
    const w = world();
    const seed = await w.open('claude');
    await w.until(seed.id, idle);
    w.type(seed.id, 'said in a chat');
    await w.until(seed.id, comesBack);
    const conversation = saidId(await w.screen(seed.id));
    await w.desk.close(seed.id);
    w.threads.set('t1', { state: 'running', conversation });
    await expect(w.desk.fromChat('t1')).rejects.toMatchObject({ code: 'desk.no_terminal' });
    w.threads.set('t1', { state: 'idle', conversation });
    const { id } = await w.desk.fromChat('t1');
    expect(w.steps[0]).toBe('let go t1');
    await w.until(id, idle);
    expect(await w.screen(id)).toContain(`ready resumed ${conversation}`);
    expect(w.guard({ id: 't1' } as Thread)).toMatchObject({ message: 'open in a terminal' });
    // Asked again, it is the one that is open.
    expect((await w.desk.fromChat('t1')).id).toBe(id);
    // And back: the same thread, no second one.
    expect(await w.desk.toChat(id)).toEqual({ threadId: 't1' });
    expect(w.guard({ id: 't1' } as Thread)).toBeNull();
    expect(w.adopted).toEqual([]);
  });
});
