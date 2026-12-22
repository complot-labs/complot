import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '../../shared/contract';
import { deskPanelId } from '../../shared/desk';
import {
  DEFAULT_SEARCH_ENGINE,
  type DockLayout,
  parseLayout,
  SEARCH_ENGINES,
  searchEngine,
  searchUrl,
} from '../../shared/dock';
import { RpcClient } from '../../shared/rpc/client';
import { RpcError } from '../../shared/rpc/errors';
import { createMemoryTransportPair } from '../../shared/rpc/transport';
import { silent } from '../git/testing/sandbox';
import { openDatabase } from '../kernel/database';
import { startKernel } from '../kernel/kernel';
import { setDriverLoadersForTests } from '../sessions';
import { createDemoDriver } from '../sessions/drivers/demo';
import { panelPages } from './index';
import { bareAddress, History } from './store';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'complot-dock-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

async function boot(dataDir: string) {
  const kernel = await startKernel({ dataDir, log: silent });
  const client = new RpcClient<Contract>({ timeoutMs: 30_000 });
  const [a, b] = createMemoryTransportPair();
  kernel.accept(b, { id: 'window:1', kind: 'window' });
  client.attach(a);
  return { kernel, client };
}

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof RpcError) return error.code;
    throw error;
  }
  throw new Error('expected the call to fail');
}

const layout: DockLayout = {
  tabs: [
    { id: 'files', kind: 'files', state: {} },
    { id: 'file:1', kind: 'file', state: { path: 'C:/repo/src/a.ts', line: 12 } },
    { id: 'terminal', kind: 'terminal', state: { sessions: ['s1'] } },
  ],
  activeId: 'file:1',
  closed: ['browser'],
  width: 520,
  open: true,
};

// A 1 × 1 PNG.
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==';

describe('dock domain', () => {
  it('remembers the panel of a thread across a restart of the host', async () => {
    const dataDir = join(tempDir(), 'data');
    mkdirSync(dataDir);
    const first = await boot(dataDir);
    expect(await first.client.call('dock.layout', { threadId: 't1' })).toBeNull();
    await first.client.call('dock.saveLayout', { threadId: 't1', layout });
    await first.client.call('dock.saveLayout', {
      threadId: 't2',
      layout: { ...layout, activeId: 'files', open: false },
    });
    expect(await first.client.call('dock.layout', { threadId: 't1' })).toEqual(layout);
    await first.kernel.stop();

    const second = await boot(dataDir);
    cleanup.push(() => second.kernel.stop());
    expect(await second.client.call('dock.layout', { threadId: 't1' })).toEqual(layout);
    expect((await second.client.call('dock.layout', { threadId: 't2' }))?.open).toBe(false);
    expect(await second.client.call('dock.layout', { threadId: 'never' })).toBeNull();
  });

  it('refuses a layout that is not one', async () => {
    const dataDir = join(tempDir(), 'data');
    mkdirSync(dataDir);
    const { kernel, client } = await boot(dataDir);
    cleanup.push(() => kernel.stop());
    const bad = [
      { ...layout, activeId: 'missing' },
      { ...layout, tabs: [...layout.tabs, layout.tabs[0]] },
      { ...layout, width: -4 },
      { ...layout, tabs: [{ id: 'x', kind: 'file', state: { text: 'a'.repeat(9000) } }] },
    ];
    for (const item of bad) {
      expect(
        await failure(
          client.call('dock.saveLayout', { threadId: 't1', layout: item as DockLayout }),
        ),
      ).toBe('invalid_params');
    }
    expect(await client.call('dock.layout', { threadId: 't1' })).toBeNull();
  });

  it('keeps a captured picture on disk and refuses anything that is not a PNG', async () => {
    const dataDir = join(tempDir(), 'data');
    mkdirSync(dataDir);
    const { kernel, client } = await boot(dataDir);
    cleanup.push(() => kernel.stop());
    const stored = await client.call('dock.storeCapture', { dataUrl: PNG, name: 'Sign up page' });
    expect(stored.name).toBe('Sign up page.png');
    expect(stored.path.startsWith(join(dataDir, 'captures'))).toBe(true);
    expect(existsSync(stored.path)).toBe(true);
    expect(readFileSync(stored.path).readUInt32BE(0)).toBe(0x89504e47);
    expect(
      await failure(
        client.call('dock.storeCapture', { dataUrl: 'data:text/html;base64,PGI+', name: 'x' }),
      ),
    ).toBe('invalid_params');
    expect(
      await failure(
        client.call('dock.storeCapture', {
          dataUrl: 'data:image/png;base64,AAAAAAAAAAAA',
          name: 'x',
        }),
      ),
    ).toBe('invalid_params');
  });
});

describe('browsing history', () => {
  function history(): History {
    const dir = tempDir();
    const db = openDatabase(join(dir, 'h.db'));
    cleanup.push(() => db.close());
    db.exec(`CREATE TABLE dock_history (url TEXT PRIMARY KEY, title TEXT NOT NULL,
      visits INTEGER NOT NULL, last_visit INTEGER NOT NULL) STRICT;`);
    return new History(db);
  }

  it('completes from what was visited: the address that starts with the words first', () => {
    const h = history();
    const now = Date.now();
    h.visit('http://localhost:5173/', 'Vite app', now - 1000);
    h.visit('http://localhost:5173/settings', 'Settings', now - 900);
    h.visit('https://docs.example.test/local-setup', 'Local setup', now - 800);
    h.visit('https://example.test/', 'Example', now - 700);
    h.visit('https://example.test/', '', now - 600);
    expect(h.search('local', 8).map((entry) => entry.url)).toEqual([
      'http://localhost:5173/',
      'http://localhost:5173/settings',
      'https://docs.example.test/local-setup',
    ]);
    // A second visit counts, and an empty title does not erase the known one.
    expect(h.search('example.test', 1)[0]).toMatchObject({ title: 'Example', visits: 2 });
    // Every word must match; titles count.
    expect(h.search('vite app', 8).map((entry) => entry.url)).toEqual(['http://localhost:5173/']);
    expect(h.search('100%', 8)).toEqual([]);
    // Nothing typed: the latest first.
    expect(h.search('', 2).map((entry) => entry.url)).toEqual([
      'https://example.test/',
      'https://docs.example.test/local-setup',
    ]);
    h.retitle('http://localhost:5173/', 'Renamed');
    expect(h.search('renamed', 8)).toHaveLength(1);
    h.clear();
    expect(h.search('', 8)).toEqual([]);
  });

  it('reads addresses the way a person types them', () => {
    expect(bareAddress('https://www.example.test/a')).toBe('example.test/a');
    expect(SEARCH_ENGINES[0]?.id).toBe(DEFAULT_SEARCH_ENGINE);
    expect(searchUrl(searchEngine('nope'), 'two words & more')).toBe(
      'https://duckduckgo.com/?q=two%20words%20%26%20more',
    );
  });
});

describe('the side panel’s pages, as its agent sees them', () => {
  it('are its browser tabs that hold a page and its Device tab, in order, the active one shown', () => {
    const panel: DockLayout = {
      tabs: [
        { id: 'files', kind: 'files', state: {} },
        { id: 'b1', kind: 'browser', state: { tabId: 'e1' } },
        { id: 'b2', kind: 'browser', state: { tabId: null } },
        { id: 'd1', kind: 'device', state: { tabId: 'e9' } },
        { id: 'b3', kind: 'browser', state: { tabId: 'e2' } },
      ],
      activeId: 'b3',
      closed: [],
      width: null,
      open: true,
    };
    const device = {
      dockTabId: 'd1',
      model: '',
      orientation: 'portrait',
      pageTabId: 'e9',
      sessionId: null,
    };
    expect(panelPages(panel)).toEqual([
      { tabId: 'e1', kind: 'page', shown: false },
      { tabId: 'device', kind: 'device', shown: false, device },
      { tabId: 'e2', kind: 'page', shown: true },
    ]);
    expect(panelPages(null)).toEqual([]);
  });

  it('name each Device tab, with the phone it draws and what it started', () => {
    const tab = (id: string, state: Record<string, unknown>) =>
      ({ id, kind: 'device', state }) as const;
    const pages = panelPages({
      tabs: [
        tab('d1', { sessionId: 't1', orientation: 'landscape' }),
        tab('d2', { model: 'pixel-10', tabId: 'e3' }),
      ],
      activeId: 'd1',
      closed: [],
      width: null,
      open: true,
    });
    expect(pages.map((page) => [page.tabId, page.shown, page.device?.model])).toEqual([
      ['device', true, ''],
      ['device-2', false, 'pixel-10'],
    ]);
    expect(pages[0]?.device).toMatchObject({
      sessionId: 't1',
      orientation: 'landscape',
      pageTabId: null,
    });
  });

  it('name each of the two phones of a Device tab, with its own page, both in front', () => {
    const state = {
      model: 'iphone-18-pro',
      tabId: 'e1',
      secondModel: 'pixel-10',
      secondTabId: 'e2',
      sessionId: 't1',
    };
    const pages = panelPages({
      tabs: [{ id: 'device', kind: 'device', state }],
      activeId: 'device',
      closed: [],
      width: null,
      open: true,
    });
    expect(pages.map((page) => [page.tabId, page.shown, page.device])).toEqual([
      [
        'device',
        true,
        expect.objectContaining({ model: 'iphone-18-pro', pageTabId: 'e1', two: true }),
      ],
      [
        'device-2',
        true,
        expect.objectContaining({ model: 'pixel-10', pageTabId: 'e2', two: true }),
      ],
    ]);
  });
});

describe('parseLayout', () => {
  it('fills what an older layout lacks and drops nothing valid', () => {
    expect(parseLayout({ tabs: [], activeId: null })).toEqual({
      tabs: [],
      activeId: null,
      closed: [],
      width: null,
      open: null,
    });
    expect(parseLayout(layout)).toEqual(layout);
    expect(parseLayout('x')).toBeNull();
    expect(parseLayout({ tabs: 'x' })).toBeNull();
  });
});

describe('a removed project', () => {
  it('takes the panel beside its terminals with it', async () => {
    const root = tempDir();
    const dataDir = join(root, 'data');
    mkdirSync(dataDir);
    const { kernel, client } = await boot(dataDir);
    cleanup.push(() => kernel.stop());
    const project = await client.call('projects.add', { path: root, name: null });
    const threadId = deskPanelId(project.id);
    const out = {
      ...layout,
      tabs: layout.tabs.map((tab, at) => (at === 0 ? { ...tab, out: true as const } : tab)),
    };
    await client.call('dock.saveLayout', { threadId, layout: out });
    // A tab that stands among the terminals is kept as one.
    expect(await client.call('dock.layout', { threadId })).toEqual(out);
    await client.call('projects.remove', { id: project.id });
    await expect.poll(() => client.call('dock.layout', { threadId })).toBeNull();
  });
});

describe('a removed thread', () => {
  it('takes its panel with it: the layout goes and its shells end, other threads keep theirs', async () => {
    const root = tempDir();
    const dataDir = join(root, 'data');
    mkdirSync(dataDir);
    // A thread needs a tool to belong to: the built-in demo, which starts nothing.
    setDriverLoadersForTests({
      demo: async () => ({ default: (context) => createDemoDriver(context, { delayMs: 1 }) }),
    });
    cleanup.push(() => setDriverLoadersForTests(null));
    const { kernel, client } = await boot(dataDir);
    cleanup.push(() => kernel.stop());
    await client.call('sessions.refreshProviders');
    const make = () =>
      client.call('sessions.createThread', {
        scope: { kind: 'project', projectId: 'p1' },
        cwd: root,
        providerId: 'demo',
        controls: {},
        title: null,
        instructions: null,
      });
    const gone = await make();
    const kept = await make();
    await client.call('dock.saveLayout', { threadId: gone.id, layout });
    await client.call('dock.saveLayout', { threadId: kept.id, layout });
    const shell = await client.call('terminal.create', { cwd: root, owner: gone.id });
    const other = await client.call('terminal.create', { cwd: root, owner: kept.id });
    cleanup.push(() => client.call('terminal.close', { id: other.id }).catch(() => undefined));

    const closed = new Promise<void>((resolve) => {
      client.on('terminal.removed', (event) => {
        if (event.id === shell.id) resolve();
      });
    });
    await client.call('sessions.removeThread', { id: gone.id });
    await closed;

    expect(await client.call('dock.layout', { threadId: gone.id })).toBeNull();
    expect(await client.call('terminal.list', { owner: gone.id })).toEqual([]);
    expect(await client.call('dock.layout', { threadId: kept.id })).toEqual(layout);
    expect((await client.call('terminal.list', { owner: kept.id })).map((t) => t.id)).toEqual([
      other.id,
    ]);
  }, 60_000);
});
