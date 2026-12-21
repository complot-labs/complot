/**
 * The side panel's toolset (`panel`): a Code thread's agent sees only the pages of its own
 * thread's side panel, looks without anyone being asked, and the app adds no card of its own
 * before an act (the coding tool's access mode asks for it).
 */
import { describe, expect, it, vi } from 'vitest';
import type { EngineTab } from '../../shared/browser';
import type { BrowserCore } from './core';
import { problemOf } from './pilot';
import type { PanelPage } from './service';
import type { SiteRules } from './sites';
import { BrowserTools, consoleLines, PANEL_LOOKS, parsePanelOptions } from './toolset';

function tabOf(state: Partial<EngineTab> & { id: string }): EngineTab {
  return {
    profile: 'person',
    url: 'http://127.0.0.1:5173/',
    title: 'Page',
    favicon: null,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 1,
    crashed: false,
    asleep: false,
    error: null,
    find: null,
    openerId: null,
    openedBy: 'person',
    createdAt: 0,
    ...state,
  };
}

type Cdp = (method: string, params: Record<string, unknown> | null) => unknown;

function panelOver(tabs: EngineTab[], panels: Record<string, PanelPage[]>, cdp: Cdp = () => ({})) {
  const calls: { method: string; params: unknown }[] = [];
  const listeners = new Set<(event: unknown) => void>();
  const emit = (tabId: string, method: string, params: unknown): void => {
    for (const listener of listeners) listener({ tabId, method, params, sessionId: null });
  };
  const core = {
    available: true,
    onTab: () => () => undefined,
    onCdp: (listener: (event: unknown) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onDetached: () => () => undefined,
    listSync: () => tabs,
    engineTab: (id: string) => tabs.find((tab) => tab.id === id) ?? null,
    held: () => false,
    agentActing: () => undefined,
    agentDone: () => undefined,
    open: vi.fn(async () => {
      throw new Error('nothing is opened for a side panel');
    }),
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      if (method !== 'cdp') return null;
      const cdpMethod = String(params.method);
      if (cdpMethod === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f' } } };
      return cdp(cdpMethod, (params.params as Record<string, unknown> | null) ?? null);
    },
  };
  const log = { child: () => log, info() {}, warn() {}, error() {}, debug() {} };
  const strings = new Proxy(
    {},
    {
      get:
        () =>
        (...args: unknown[]) =>
          args.join(' '),
    },
  );
  const tools = new BrowserTools({
    core: core as unknown as BrowserCore,
    sites: { rule: () => null } as unknown as SiteRules,
    log: log as never,
    strings: () => strings as never,
    panelPages: (threadId) => panels[threadId] ?? [],
  });
  const definition = tools.panelDefinition();
  const requestApproval = vi.fn(async () => 'allow' as const);
  const contextOf = (thread: string) =>
    ({
      grant: { id: `g-${thread}`, sessionKey: `thread:${thread}`, label: 'T', threadId: thread },
      options: parsePanelOptions({ thread }),
      signal: new AbortController().signal,
      requestApproval,
    }) as never;
  const run = (name: string, input: Record<string, unknown>, thread = 'a') => {
    const tool = definition.tools.find((entry) => entry.name === name);
    if (tool === undefined) throw new Error(`no ${name}`);
    return tool.run(input, contextOf(thread));
  };
  return { definition, run, calls, core, requestApproval, emit };
}

const text = (outcome: unknown): string =>
  typeof outcome === 'string' ? outcome : JSON.stringify(outcome);

const mine = tabOf({ id: 'p1', url: 'http://127.0.0.1:5173/', title: 'Shop' });
const second = tabOf({ id: 'p2', url: 'http://127.0.0.1:5173/cart', title: 'Cart' });
const theirs = tabOf({ id: 'p3', url: 'http://127.0.0.1:4000/', title: 'Other thread' });
const agents = tabOf({ id: 'a1', profile: 'agent:scout', openedBy: 'agent', title: 'Scout' });
const PANELS: Record<string, PanelPage[]> = {
  a: [
    { tabId: 'p1', kind: 'page', shown: false },
    { tabId: 'p2', kind: 'page', shown: true },
    // A page of an agent's browser never counts, even if a layout named it.
    { tabId: 'a1', kind: 'page', shown: false },
  ],
  b: [{ tabId: 'p3', kind: 'page', shown: true }],
};

describe('the side panel’s toolset', () => {
  it('lets only tools that look through ahead of time, says no fixed instructions, offers no extras', () => {
    const { definition } = panelOver([], {});
    expect(definition.id).toBe('panel');
    expect(definition.instructions).toBeUndefined();
    const names = definition.tools.map((tool) => tool.name);
    expect(new Set(definition.allowAhead)).toEqual(new Set(PANEL_LOOKS));
    for (const look of PANEL_LOOKS) {
      expect(names).toContain(look);
      const tool = definition.tools.find((entry) => entry.name === look);
      expect(tool?.annotations?.readOnlyHint, look).toBe(true);
    }
    for (const act of ['navigate', 'click', 'hover', 'type', 'press', 'select', 'scroll', 'drag']) {
      expect(names).toContain(act);
      expect(definition.allowAhead).not.toContain(act);
    }
    for (const absent of ['ask_person', 'request_purchase', 'upload', 'evaluate']) {
      expect(names).not.toContain(absent);
    }
    // Each says what it is for in a line.
    for (const tool of definition.tools) {
      expect(tool.description.split('\n')).toHaveLength(1);
      expect(tool.description.length).toBeLessThan(240);
    }
  });

  it('lists the thread’s own pages only, the shown one marked', async () => {
    const { run } = panelOver([mine, second, theirs, agents], PANELS);
    const listed = text(await run('tabs', {}));
    expect(listed).toContain('p1');
    expect(listed).toMatch(/p2[^\n]*shown/);
    expect(listed).not.toContain('p3');
    expect(listed).not.toContain('a1');
  });

  it('refuses another thread’s page and an agent’s page by id', async () => {
    const { run } = panelOver([mine, second, theirs, agents], PANELS);
    await expect(run('text', { tabId: 'p3' })).rejects.toThrow(/no tab p3 in the side panel/);
    await expect(run('text', { tabId: 'a1' })).rejects.toThrow(/no tab a1 in the side panel/);
  });

  it('with no page in the side panel, says so in one line and opens nothing', async () => {
    const { run, core } = panelOver([theirs], PANELS);
    const listed = text(await run('tabs', {}, 'c'));
    expect(listed).toMatch(/^No page is open in the side panel of this thread\./);
    expect(listed.split('\n')).toHaveLength(1);
    await expect(run('navigate', { url: 'http://127.0.0.1:5173/' }, 'c')).rejects.toThrow(
      /No page is open in the side panel/,
    );
    await expect(run('screenshot', {}, 'c')).rejects.toThrow(/No page is open/);
    expect(core.open).not.toHaveBeenCalled();
  });

  it('goes to an address in the shown page, without a card of the app’s own', async () => {
    const { run, calls, requestApproval } = panelOver([mine, second], PANELS);
    const loaded = text(await run('navigate', { url: 'http://127.0.0.1:5173/done' }));
    expect(loaded).toContain('Loaded.');
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'navigate',
        params: { tabId: 'p2', url: 'http://127.0.0.1:5173/done' },
      }),
    );
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it('reads the console: errors, warnings and failed requests, kept by the page since it loaded', async () => {
    let emit: ((tabId: string, method: string, params: unknown) => void) | null = null;
    const replayed: Cdp = (method) => {
      if (method === 'Runtime.enable') {
        emit?.('p2', 'Runtime.consoleAPICalled', {
          type: 'error',
          args: [{ type: 'string', value: 'Cart failed to load' }],
          stackTrace: { callFrames: [{ url: 'http://127.0.0.1:5173/app.js', lineNumber: 11 }] },
        });
        emit?.('p2', 'Runtime.consoleAPICalled', { type: 'log', args: [{ value: 'hello' }] });
        emit?.('p2', 'Runtime.exceptionThrown', {
          exceptionDetails: {
            text: 'Uncaught',
            url: 'http://127.0.0.1:5173/app.js',
            lineNumber: 20,
            exception: { description: 'TypeError: x is not a function\n    at app.js:21' },
          },
        });
        // Another page's event is not this page's.
        emit?.('p1', 'Runtime.consoleAPICalled', { type: 'error', args: [{ value: 'elsewhere' }] });
      }
      if (method === 'Log.enable') {
        emit?.('p2', 'Log.entryAdded', {
          entry: {
            source: 'network',
            level: 'error',
            text: 'Failed to load resource: the server responded with a status of 404 (Not Found)',
            url: 'http://127.0.0.1:5173/missing.png',
          },
        });
      }
      return {};
    };
    const over = panelOver([mine, second], PANELS, replayed);
    emit = over.emit;
    const read = text(await over.run('console', {}));
    expect(read).toContain('error: Cart failed to load (http://127.0.0.1:5173/app.js:12)');
    expect(read).toContain('error: Uncaught TypeError: x is not a function');
    expect(read).toContain(
      'failed request: the server responded with a status of 404 (Not Found) (http://127.0.0.1:5173/missing.png)',
    );
    expect(read).not.toContain('hello');
    expect(read).not.toContain('elsewhere');
    // Turned off again at once: nothing streams from a page nobody asked about.
    const sent = over.calls
      .filter((call) => call.method === 'cdp')
      .map((call) => (call.params as { method: string }).method);
    expect(sent.indexOf('Log.disable')).toBeGreaterThan(sent.indexOf('Log.enable'));
    expect(sent.indexOf('Runtime.disable')).toBeGreaterThan(sent.indexOf('Runtime.enable'));
  });

  it('says a clean console in one line', async () => {
    const { run } = panelOver([mine, second], PANELS);
    expect(text(await run('console', {}))).toMatch(/no errors or warnings, and no failed requests/);
  });

  it('takes another screenful of a long page where it is, without scrolling it', async () => {
    const shots: Record<string, unknown>[] = [];
    const cdp: Cdp = (method, params) => {
      if (method === 'Page.getLayoutMetrics') {
        return {
          cssVisualViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 },
          cssContentSize: { width: 800, height: 2000 },
        };
      }
      if (method === 'Page.captureScreenshot') {
        shots.push(params ?? {});
        return { data: 'AAAA' };
      }
      return {};
    };
    const { run, calls } = panelOver([mine, second], PANELS, cdp);
    const first = text(await run('screenshot', {}));
    expect(first).toContain('the page is 4 screens tall');
    const third = text(await run('screenshot', { part: 3 }));
    expect(third).toContain('part 3 of 4');
    expect(shots.at(-1)).toMatchObject({
      clip: { x: 0, y: 1200, width: 800, height: 600 },
      captureBeyondViewport: true,
    });
    const last = text(await run('screenshot', { part: 9 }));
    expect(last).toContain('part 4 of 4');
    expect(shots.at(-1)).toMatchObject({ clip: { y: 1800, height: 200 } });
    const scrolled = calls.some(
      (call) =>
        call.method === 'cdp' &&
        /scroll|dispatchMouse/i.test(String((call.params as { method: string }).method)),
    );
    expect(scrolled).toBe(false);
  });
});

describe('a page’s console, in words', () => {
  it('keeps errors and warnings, drops the rest, says each once with how often', () => {
    const error = problemOf('Runtime.consoleAPICalled', {
      type: 'error',
      args: [{ value: 'boom' }, { value: 3 }],
    });
    expect(error).toEqual({ level: 'error', source: 'console', text: 'boom 3', where: null });
    expect(problemOf('Runtime.consoleAPICalled', { type: 'info', args: [] })).toBeNull();
    expect(problemOf('Log.entryAdded', { entry: { level: 'verbose', text: 'x' } })).toBeNull();
    // The engine's notes about its own setup are not the page's.
    expect(
      problemOf('Runtime.consoleAPICalled', {
        type: 'warning',
        args: [
          { value: '%cElectron Security Warning (Insecure Content-Security-Policy)' },
          { value: 'font-weight: bold;' },
        ],
      }),
    ).toBeNull();
    const warning = problemOf('Runtime.consoleAPICalled', {
      type: 'warning',
      args: [{ value: 'w' }],
    });
    if (error === null || warning === null) throw new Error('read nothing');
    expect(consoleLines([error, error, warning])).toEqual(['- error: boom 3 ×2', '- warning: w']);
  });

  it('is bounded: a page that logs in a loop does not flood the agent', () => {
    const many = Array.from({ length: 100 }, (_, index) => ({
      level: 'error' as const,
      source: 'console' as const,
      text: `error ${index} ${'x'.repeat(1000)}`,
      where: null,
    }));
    const lines = consoleLines(many);
    expect(lines).toHaveLength(41);
    expect(lines.at(-1)).toBe('(60 more not shown.)');
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThan(330);
  });
});
