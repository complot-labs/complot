import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PreviewChange, PreviewState } from '../../shared/preview';
import type { Item, ItemOp } from '../../shared/sessions';
import type { TerminalInfo } from '../../shared/terminal';
import type { SessionsEvent } from '../sessions/engine/service';
import {
  type FollowerOptions,
  type HeldLook,
  PreviewFollower,
  ranInFolder,
  terminalAddresses,
} from './follower';

/*
 * The preview's rules on whole turns: the engine's events go in, what the side
 * panel is told comes out. Servers answer through a stand-in look, so each case
 * says which address answers with a page.
 */

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const task of cleanup.splice(0).reverse()) task();
});

function folder(files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'complot-preview-turn-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

interface Setup {
  readonly cwd: string;
  readonly code?: boolean;
  readonly pages?: Record<string, 'page' | 'other'>;
  readonly terminals?: TerminalInfo[];
  readonly held?: string[] | ((look: HeldLook) => string[]);
  readonly stored?: Partial<PreviewState>;
  /** How soon a look is taken while the turn works (by default, never in a test). */
  readonly progressMs?: number;
}

function follow(setup: Setup) {
  const said: PreviewChange[] = [];
  let state: PreviewState = {
    threadId: 't1',
    target: null,
    closed: false,
    turnId: null,
    ...setup.stored,
  };
  const options: FollowerOptions = {
    thread: (id) => (id === 't1' ? { cwd: setup.cwd, code: setup.code ?? true } : null),
    terminals: () => setup.terminals ?? [],
    probe: async (url) => setup.pages?.[url] ?? null,
    heldBy: async (look) =>
      typeof setup.held === 'function' ? setup.held(look) : (setup.held ?? []),
    pageUrl: async (_root, file) => `http://127.0.0.1:1234/${file.split(/[\\/]/).at(-1)}`,
    load: () => state,
    save: (next) => {
      state = next;
    },
    emit: (change) => said.push(change),
    warn: (what, error) => {
      throw new Error(`${what}: ${String(error)}`);
    },
    wait: async () => undefined,
    answerWaitMs: 0,
    progressMs: setup.progressMs ?? 60_000,
    endMs: 0,
  };
  const follower = new PreviewFollower(options);
  cleanup.push(() => follower.stop());
  let seq = 0;
  const add = (item: Omit<Item, 'id' | 'seq' | 'turnId' | 'at'>): SessionsEvent => {
    seq += 1;
    const op: ItemOp = {
      op: 'add',
      item: { id: `i${seq}`, seq, turnId: 'turn1', at: seq, ...item } as Item,
    };
    return { type: 'itemsChanged', threadId: 't1', ops: [op] };
  };
  /** One turn of the thread; 'pause' lets the looks taken while it works run. */
  const turn = async (
    ...steps: (SessionsEvent | 'pause')[]
  ): Promise<PreviewChange | undefined> => {
    follower.onEvent(add({ kind: 'user', text: 'make it', attachments: [] } as never));
    for (const step of steps) {
      if (step !== 'pause') follower.onEvent(step);
      else {
        await new Promise((done) => setTimeout(done, 40));
        await Promise.all([...follower.settled]);
      }
    }
    follower.onEvent({
      type: 'turnEnded',
      outcome: { threadId: 't1', turnId: 'turn1', status: 'completed', text: '', error: null },
    });
    await new Promise((done) => setTimeout(done, 10));
    await Promise.all([...follower.settled]);
    return said.at(-1);
  };
  const command = (output: string, cwd: string | null = null, text = 'npm run dev') =>
    add({
      kind: 'tool',
      tool: {
        name: 'bash',
        category: 'command',
        title: text,
        status: 'done',
        detail: {
          type: 'command',
          command: text,
          cwd,
          output,
          truncated: false,
          exitCode: 0,
        },
        startedAt: 0,
        endedAt: 1,
        parentItemId: null,
      },
    } as never);
  const edit = (path: string) =>
    add({
      kind: 'tool',
      tool: {
        name: 'write',
        category: 'edit',
        title: path,
        status: 'done',
        detail: { type: 'edit', path, added: 3, removed: 0, patch: null },
        startedAt: 0,
        endedAt: 1,
        parentItemId: null,
      },
    } as never);
  return { said, turn, command, edit, state: () => state };
}

function terminalOf(owner: string, cwd: string, urls: string[]): TerminalInfo {
  return {
    id: `term-${owner}`,
    title: 'dev',
    shellId: 'pwsh',
    kind: 'task',
    task: 'dev',
    owner,
    cwd,
    currentCwd: cwd,
    pid: 100,
    cols: 80,
    rows: 24,
    status: 'running',
    exitCode: null,
    integration: true,
    command: null,
    lastCommand: null,
    urls,
    createdAt: 1,
  } as TerminalInfo;
}

describe('a turn that started a server', () => {
  it('shows the address its command printed in the folder', async () => {
    const cwd = folder({ 'index.html': '<p>hi</p>', 'server.js': '' });
    const run = follow({ cwd, pages: { 'http://localhost:3000/': 'page' } });
    const change = await run.turn(run.command('Server listening on port 3000'));
    expect(change).toMatchObject({
      phase: 'end',
      news: true,
      target: { kind: 'server', url: 'http://localhost:3000/' },
    });
  });

  it('refuses a server whose command ran in another folder', async () => {
    const cwd = folder();
    const elsewhere = folder();
    const run = follow({ cwd, pages: { 'http://localhost:5173/': 'page' } });
    const change = await run.turn(run.command('  ➜  Local:   http://localhost:5173/', elsewhere));
    expect(change).toBeUndefined();
    expect(ranInFolder(cwd, elsewhere)).toBe(false);
    expect(ranInFolder(cwd, join(cwd, 'web'))).toBe(true);
    expect(ranInFolder(cwd, null)).toBe(true);
  });

  it('offers the start at once when the server the turn ran is gone at its end', async () => {
    const cwd = folder({
      'package.json': '{"name":"menu","scripts":{"dev":"node server.js"}}',
      'index.html': '',
    });
    const run = follow({ cwd });
    const change = await run.turn(run.command('Server running at http://localhost:4318/'));
    expect(change).toMatchObject({ news: true, target: { kind: 'start', script: 'dev' } });
  });

  it('turns a shown server that stopped into its start, quietly', async () => {
    const cwd = folder({ 'package.json': '{"scripts":{"dev":"vite"}}' });
    const run = follow({
      cwd,
      stored: {
        target: { kind: 'server', url: 'http://localhost:5173/', root: cwd, refreshes: true },
      },
    });
    const change = await run.turn();
    expect(change).toMatchObject({ news: false, target: { kind: 'start' } });
  });

  it('of a data server and a page server, shows the page one', async () => {
    const cwd = folder({ 'package.json': '{"scripts":{"dev":"vite"}}' });
    const run = follow({
      cwd,
      pages: { 'http://localhost:4000/': 'other', 'http://localhost:5173/': 'page' },
    });
    const change = await run.turn(
      run.command('  ➜  Local:   http://localhost:5173/'),
      run.command('API listening on port 4000'),
    );
    expect(change?.target).toMatchObject({
      kind: 'server',
      url: 'http://localhost:5173/',
      refreshes: true,
    });
  });

  it('is there quietly when found while the turn works, and comes forward at its end', async () => {
    const cwd = folder({ 'package.json': '{"scripts":{"dev":"vite"}}' });
    const run = follow({ cwd, progressMs: 1, pages: { 'http://localhost:5173/': 'page' } });
    const change = await run.turn(run.command('  ➜  Local:   http://localhost:5173/'), 'pause');
    expect(run.said.map((said) => [said.phase, said.news])).toEqual([
      ['progress', true],
      ['end', true],
    ]);
    expect(change?.target).toMatchObject({ kind: 'server', url: 'http://localhost:5173/' });
  });

  it('finds a server a command left in a shell of its own, by the address the turn named', async () => {
    const cwd = folder({
      'package.json': '{"scripts":{"dev":"node server.js"}}',
      'index.html': '',
    });
    const run = follow({
      cwd,
      pages: { 'http://localhost:4318/': 'page' },
      held: (look) => look.named.filter((url) => url === 'http://localhost:4318/'),
    });
    // Recorded with OpenCode 2.6: the server's own words go to a file of the tool's.
    const change = await run.turn(
      run.command('Command moved to the background (shell ID: sh_1).\nPID: 7144'),
      run.command('200', null, 'curl -s -o /dev/null -w "%{http_code}" http://localhost:4318/'),
    );
    expect(change).toMatchObject({
      news: true,
      target: { kind: 'server', url: 'http://localhost:4318/' },
    });
  });

  it('finds a server only a process of the thread holds', async () => {
    const cwd = folder({ 'package.json': '{"scripts":{"dev":"vite"}}', 'src/main.ts': '' });
    const run = follow({
      cwd,
      pages: { 'http://localhost:5174/': 'page' },
      held: ['http://localhost:5174/'],
    });
    const change = await run.turn(run.edit(join(cwd, 'src', 'main.ts')));
    expect(change?.target).toMatchObject({ kind: 'server', url: 'http://localhost:5174/' });
  });

  it("reads its own terminals' addresses, never another thread's", () => {
    const cwd = folder();
    const terminals = [
      terminalOf('t1', cwd, ['http://localhost:8080']),
      terminalOf('t2', cwd, ['http://localhost:9090']),
      terminalOf('t1', folder(), ['http://localhost:7070']),
    ];
    expect(terminalAddresses(terminals, 't1', cwd)).toEqual(['http://localhost:8080/']);
    // A project's own panel, beside its terminals: whoever's they are, in its folder.
    expect(terminalAddresses(terminals, null, cwd)).toContain('http://localhost:8080/');
    expect(terminalAddresses(terminals, null, join(cwd, 'elsewhere'))).toEqual([]);
  });
});

describe('a turn that wrote a page', () => {
  it('shows a page file with no server, and loads it again', async () => {
    const cwd = folder({ 'index.html': '<p>hi</p>', 'style.css': '' });
    const run = follow({ cwd });
    const change = await run.turn(run.edit(join(cwd, 'index.html')), run.edit('style.css'));
    expect(change).toMatchObject({
      news: true,
      reload: true,
      target: { kind: 'file', url: 'http://127.0.0.1:1234/index.html' },
    });
  });

  it('offers the start of a web project whose server is not running', async () => {
    const cwd = folder({
      'package.json': '{"name":"shop","scripts":{"dev":"vite"}}',
      'src/App.tsx': '',
    });
    const run = follow({ cwd });
    const change = await run.turn(run.edit(join(cwd, 'src', 'App.tsx')));
    expect(change?.target).toMatchObject({
      kind: 'start',
      name: 'shop',
      script: 'dev',
      command: 'vite',
    });
  });

  it("finds a monorepo's app by the files the turn changed", async () => {
    const cwd = folder({
      'package.json': '{"scripts":{"dev":"turbo run dev"}}',
      'apps/web/package.json': '{"name":"web","scripts":{"dev":"next dev"}}',
      'apps/web/app/page.tsx': '',
    });
    const run = follow({ cwd });
    const change = await run.turn(run.edit(join(cwd, 'apps', 'web', 'app', 'page.tsx')));
    expect(change?.target).toMatchObject({
      kind: 'start',
      root: join(cwd, 'apps', 'web'),
      name: 'web',
    });
  });
});

describe('when nothing new is shown', () => {
  it('a turn with no changes and no server says nothing', async () => {
    const run = follow({ cwd: folder({ 'package.json': '{"scripts":{"dev":"vite"}}' }) });
    expect(await run.turn()).toBeUndefined();
  });

  it('a turn that changed nothing a browser shows keeps the running server, with no news', async () => {
    const cwd = folder({ 'package.json': '{"scripts":{"dev":"vite"}}', 'README.md': '' });
    const run = follow({
      cwd,
      pages: { 'http://localhost:5173/': 'page' },
      stored: {
        target: { kind: 'server', url: 'http://localhost:5173/', root: cwd, refreshes: true },
      },
    });
    const change = await run.turn(run.edit(join(cwd, 'README.md')));
    expect(change).toMatchObject({ news: false, reload: false, target: { kind: 'server' } });
  });

  it('an Expo app is left to the Device tab', async () => {
    const cwd = folder({
      'package.json': '{"dependencies":{"expo":"54.0.0"},"scripts":{"start":"expo start"}}',
      'app.json': '{"expo":{"name":"a"}}',
      'index.html': '',
    });
    const run = follow({ cwd });
    expect(await run.turn(run.edit(join(cwd, 'index.html')))).toBeUndefined();
  });

  it("an agent's conversation is not Code", async () => {
    const cwd = folder({ 'index.html': '' });
    const run = follow({ cwd, code: false });
    expect(await run.turn(run.edit(join(cwd, 'index.html')))).toBeUndefined();
  });
});
