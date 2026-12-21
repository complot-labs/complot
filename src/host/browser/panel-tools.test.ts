/**
 * The side panel's toolset (`panel`): a Code thread's agent sees only the pages of its own
 * thread's side panel, looks without anyone being asked, and the app adds no card of its own
 * before an act (the coding tool's access mode asks for it).
 */
import { describe, expect, it, vi } from 'vitest';
import type { EngineTab } from '../../shared/browser';
import type { BrowserCore } from './core';
import { PHONE_NO_MOUSE, PHONE_SCROLL, type PhoneScroll, Pilot, problemOf } from './pilot';
import type { DeviceAct, PanelDevice, PanelDevices, PanelPage } from './service';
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

function panelOver(
  tabs: EngineTab[],
  panels: Record<string, PanelPage[]>,
  cdp: Cdp = () => ({}),
  devices: PanelDevices | null = null,
) {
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
    panelDevices: () => devices,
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
  return { definition, run, calls, core, requestApproval, emit, tools };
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
    for (const act of [
      'navigate',
      'click',
      'hover',
      'type',
      'press',
      'select',
      'scroll',
      'drag',
      'rotate',
    ]) {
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

const ANDROID: PanelDevice = {
  dockTabId: 'd1',
  source: 'android',
  model: '',
  orientation: 'portrait',
  pageTabId: null,
  serial: 'emulator-5554',
  want: null,
  sessionId: 't1',
};

/** The device domain's side, recorded: a live device unless `state` says otherwise. */
function devicesOf(state: string | null = null) {
  const acts: DeviceAct[] = [];
  const reads: (string | null)[] = [];
  const devices: PanelDevices = {
    shrink: () => 1,
    now: async () => ({ what: '"Android emulator Pixel 9" 1080×2424 portrait', state }),
    read: async (_thread, _id, _device, query) => {
      reads.push(query);
      return 'Device screen 1080×2424 portrait.\n- text "Hello"\n- button "Count" [d1]';
    },
    picture: async () => ({ text: 'A picture of the device', png: 'iVBOR' }),
    act: async (_thread, _id, _device, act) => {
      acts.push(act);
      return `did ${act.kind}`;
    },
  };
  return { devices, acts, reads };
}

describe('the side panel’s toolset on the Device tab', () => {
  const withDevice = (device: PanelDevice, shown = true): Record<string, PanelPage[]> => ({
    a: [
      { tabId: 'p1', kind: 'page', shown: false },
      { tabId: 'device', kind: 'device', shown, device },
    ],
  });

  it('lists the thread’s Device tab with what it is and whether it is live', async () => {
    const live = devicesOf();
    const listed = text(
      await panelOver([mine], withDevice(ANDROID), undefined, live.devices).run('tabs', {}),
    );
    expect(listed).toContain('- p1 page');
    expect(listed).toContain(
      '- device device "Android emulator Pixel 9" 1080×2424 portrait (shown, live)',
    );
    const stopped = devicesOf('The Android device emulator-5554 is stopped.');
    const said = text(
      await panelOver([mine], withDevice(ANDROID, false), undefined, stopped.devices).run(
        'tabs',
        {},
      ),
    );
    expect(said).toMatch(/- device device [^\n]* The Android device emulator-5554 is stopped\./);
    // Another thread sees no Device tab of this one.
    expect(
      text(
        await panelOver([theirs], withDevice(ANDROID), undefined, live.devices).run(
          'tabs',
          {},
          'b',
        ),
      ),
    ).not.toContain('device');
  });

  it('reads and pictures an Android screen without asking, in words as well', async () => {
    const { devices, reads } = devicesOf();
    const { run, requestApproval } = panelOver([mine], withDevice(ANDROID), undefined, devices);
    expect(text(await run('read', { tabId: 'device' }))).toContain('button "Count" [d1]');
    expect(text(await run('find', { tabId: 'device', query: 'Count' }))).toContain('Count');
    expect(reads).toEqual([null, 'Count']);
    const picture = await run('screenshot', { tabId: 'device' });
    expect(picture).toMatchObject({
      content: [
        { type: 'text', text: 'A picture of the device' },
        { type: 'image', data: 'iVBOR', mimeType: 'image/png' },
      ],
    });
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it('a stopped device answers its state in one line and nothing is started or read', async () => {
    const { devices, reads, acts } = devicesOf('The Android device emulator-5554 is stopped.');
    const { run, core } = panelOver([mine], withDevice(ANDROID), undefined, devices);
    expect(await run('read', { tabId: 'device' })).toBe(
      'The Android device emulator-5554 is stopped.',
    );
    expect(await run('click', { tabId: 'device', ref: 'd1' })).toBe(
      'The Android device emulator-5554 is stopped.',
    );
    expect(reads).toEqual([]);
    expect(acts).toEqual([]);
    expect(core.open).not.toHaveBeenCalled();
  });

  it('acts on the device by reference, by a point of its picture, by key and turn, with no card of the app’s', async () => {
    const { devices, acts } = devicesOf();
    const { run, requestApproval } = panelOver([mine], withDevice(ANDROID), undefined, devices);
    await run('click', { tabId: 'device', ref: 'd1' });
    await run('click', { tabId: 'device', x: 100, y: 200 });
    await run('type', { tabId: 'device', text: 'hola', submit: true });
    await run('press', { tabId: 'device', key: 'Back' });
    await run('navigate', { tabId: 'device', action: 'back' });
    await run('scroll', { tabId: 'device', direction: 'up' });
    await run('rotate', { tabId: 'device' });
    expect(acts).toEqual([
      { kind: 'press', ref: 'd1', x: null, y: null },
      { kind: 'press', ref: null, x: 100, y: 200 },
      { kind: 'type', text: 'hola', ref: null },
      { kind: 'key', key: 'Enter' },
      { kind: 'key', key: 'Back' },
      { kind: 'key', key: 'GoBack' },
      { kind: 'scroll', direction: 'up' },
      { kind: 'rotate' },
    ]);
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it('a page is pressed by reference only, and only the Device tab turns', async () => {
    const { devices } = devicesOf();
    const { run } = panelOver([mine], withDevice(ANDROID), undefined, devices);
    await expect(run('click', { tabId: 'p1', x: 3, y: 4 })).rejects.toThrow(/reference/);
    await expect(run('rotate', {})).rejects.toThrow(/Only the Device tab turns/);
    await expect(run('read', { tabId: 'device-2' })).rejects.toThrow(/no device-2/);
  });

  it('a web build is its page in the phone: the page tools read it by the device id', async () => {
    const web: PanelDevice = { ...ANDROID, source: 'web', serial: null, pageTabId: 'w1' };
    const inPhone = tabOf({ id: 'w1', profile: 'device', title: 'Expo Min' });
    let emit: ((tabId: string, method: string, params: unknown) => void) | null = null;
    const replayed: Cdp = (method) => {
      if (method === 'Runtime.enable') {
        emit?.('w1', 'Runtime.consoleAPICalled', {
          type: 'error',
          args: [{ value: 'in the phone' }],
        });
      }
      return {};
    };
    const { devices } = devicesOf('The Device tab shows no app: its dev server is not running.');
    const over = panelOver(
      [mine, inPhone],
      { a: [{ tabId: 'device', kind: 'device', shown: true, device: web }] },
      replayed,
      devices,
    );
    emit = over.emit;
    expect(text(await over.run('tabs', {}))).toMatch(/^- device device [^\n]*\(shown, live\)$/);
    expect(text(await over.run('console', { tabId: 'device' }))).toContain('error: in the phone');
    await expect(over.run('click', { tabId: 'device', x: 1, y: 2 })).rejects.toThrow(
      /by reference/,
    );
  });

  it('a phone has no pointer: hover, drag and another button answer one line at once, and are not asked about', async () => {
    const { devices, acts } = devicesOf();
    const { run, tools, calls } = panelOver([mine], withDevice(ANDROID), undefined, devices);
    expect(await run('hover', { tabId: 'device', ref: 'd1' })).toMatch(/^A phone has no pointer/);
    expect(await run('drag', { tabId: 'device', from: 'd1', to: 'd2' })).toMatch(/^A phone is not/);
    expect(await run('click', { tabId: 'device', ref: 'd1', button: 'right' })).toMatch(
      /one kind of press/,
    );
    expect(await run('click', { tabId: 'device', ref: 'd1', modifiers: ['Shift'] })).toMatch(
      /one kind of press/,
    );
    expect(acts).toEqual([]);
    // Said before the person is asked: no card for a call that acts on nothing.
    const hover = JSON.stringify({ tabId: 'device', ref: 'd1' });
    expect(await tools.screenPanel('a', 'complot-panel_hover', hover)).toMatch(/no pointer/);
    expect(await tools.screenPanel('a', 'mcp__complot-panel__drag', '{"tabId":"device"}')).toMatch(
      /not dragged/,
    );
    // A page, another thread, a plain press, another tool: asked about as usual.
    expect(await tools.screenPanel('a', 'complot-panel_hover', '{"tabId":"p1","ref":"e1"}')).toBe(
      null,
    );
    expect(await tools.screenPanel('b', 'complot-panel_hover', hover)).toBe(null);
    expect(await tools.screenPanel('a', 'complot-panel_click', hover)).toBe(null);
    expect(await tools.screenPanel('a', 'bash', hover)).toBe(null);
    expect(calls.filter((call) => call.method === 'cdp')).toEqual([]);
  });

  it('an Android press by reference that would land elsewhere is refused before it is asked about', async () => {
    const { devices } = devicesOf();
    const screened: string[] = [];
    devices.screenPress = async (_thread, _id, _device, ref) => {
      screened.push(ref);
      return ref === 'd14' ? 'd14 “Count” is covered by “Reload” where it would be pressed.' : null;
    };
    const { tools } = panelOver([mine], withDevice(ANDROID), undefined, devices);
    const press = (input: Record<string, unknown>) =>
      tools.screenPanel('a', 'complot-panel_click', JSON.stringify(input));
    expect(await press({ tabId: 'device', ref: 'd14' })).toMatch(/covered by “Reload”/);
    expect(await press({ tabId: 'device', ref: 'd2' })).toBe(null);
    expect(
      await tools.screenPanel(
        'a',
        'complot-panel_type',
        '{"tabId":"device","ref":"d3","text":"a"}',
      ),
    ).toBe(null);
    // A point of the picture is the agent's own aim: asked about as it is.
    expect(await press({ tabId: 'device', x: 10, y: 20 })).toBe(null);
    expect(screened).toEqual(['d14', 'd2', 'd3']);
  });

  it('on the phone’s page no scripted mouse is sent: a swipe moves the nearest list, a hover is one line', async () => {
    const web: PanelDevice = { ...ANDROID, source: 'web', serial: null, pageTabId: 'w1' };
    const inPhone = tabOf({ id: 'w1', profile: 'device', title: 'Expo Min' });
    const page: Cdp = (method) => {
      if (method === 'Page.getLayoutMetrics') {
        return {
          cssVisualViewport: { clientWidth: 402, clientHeight: 874, pageX: 0, pageY: 0 },
          cssContentSize: { width: 402, height: 874 },
        };
      }
      if (method === 'Page.createIsolatedWorld') return { executionContextId: 7 };
      if (method === 'Runtime.evaluate') {
        return {
          result: { value: { list: true, moved: 699, at: 699, end: 1400, x: 201, y: 690 } },
        };
      }
      return {};
    };
    const { devices } = devicesOf();
    const { run, calls } = panelOver(
      [mine, inPhone],
      { a: [{ tabId: 'device', kind: 'device', shown: true, device: web }] },
      page,
      devices,
    );
    const started = Date.now();
    expect(await run('scroll', { tabId: 'device', direction: 'down' })).toMatchObject({
      content: [
        { type: 'text', text: 'Scrolled down 699 pixels. The list is now at 699 of 1400.' },
      ],
    });
    expect(await run('hover', { tabId: 'device', ref: 'e1' })).toMatch(/^A phone has no pointer/);
    expect(Date.now() - started).toBeLessThan(1000);
    const sent = calls.map((call) => String((call.params as { method?: unknown }).method));
    expect(sent).not.toContain('Input.dispatchMouseEvent');
    expect(sent).toContain('Runtime.evaluate');
  });

  it('a swipe with no ref where nothing scrolls goes to the largest list in view, as a finger would', () => {
    // A screen 402×874: a heading at its middle, and under it a list that scrolls (1502 of room).
    type Box = { scrollTop: number; scrollLeft: number; parentElement: Box | null } & Record<
      string,
      unknown
    >;
    const box = (rect: number[], height: number, overflow: string, parent: Box | null): Box => ({
      nodeType: 1,
      parentElement: parent,
      scrollTop: 0,
      scrollLeft: 0,
      scrollHeight: height,
      clientHeight: rect[3] ?? 0,
      scrollWidth: 402,
      clientWidth: 402,
      overflow,
      getBoundingClientRect: () => ({
        left: rect[0],
        top: rect[1],
        right: (rect[0] ?? 0) + (rect[2] ?? 0),
        bottom: (rect[1] ?? 0) + (rect[3] ?? 0),
      }),
      scrollBy(this: Box, to: { top: number }) {
        const room = (this.scrollHeight as number) - (this.clientHeight as number);
        this.scrollTop = Math.max(0, Math.min(room, this.scrollTop + to.top));
      },
    });
    const page = box([0, 0, 402, 874], 874, 'visible', null);
    const body = box([0, 0, 402, 874], 874, 'visible', page);
    const heading = box([0, 400, 402, 60], 60, 'visible', body);
    const small = box([0, 470, 402, 40], 90, 'auto', body);
    const list = box([0, 520, 402, 354], 1856, 'auto', body);
    const swipe = new Function(
      'document',
      'getComputedStyle',
      'innerWidth',
      'innerHeight',
      'args',
      `return (${PHONE_SCROLL}).apply(null, args);`,
    ) as (...args: unknown[]) => PhoneScroll;
    const document = {
      scrollingElement: page,
      documentElement: page,
      body,
      elementFromPoint: () => heading,
      querySelectorAll: () => [page, body, heading, small, list],
    };
    const style = (el: Box) => ({ overflowY: el.overflow, overflowX: 'visible' });
    expect(swipe(document, style, 402, 874, [201, 437, 0, 699])).toEqual({
      list: true,
      moved: 699,
      at: 699,
      end: 1502,
      x: 201,
      y: 697,
    });
    expect(small.scrollTop).toBe(0);
    // A finger on the small list moves that one.
    document.elementFromPoint = () => small;
    expect(swipe(document, style, 402, 874, [201, 490, 0, 699])).toMatchObject({ moved: 50 });
  });

  it('one guard: no scripted mouse reaches a phone’s page, whatever path sends it; it fails at once', async () => {
    const inPhone = tabOf({ id: 'w1', profile: 'device', title: 'Expo Min' });
    const { core, calls } = panelOver([mine, inPhone], {});
    const log = { child: () => log, info() {}, warn() {}, error() {}, debug() {} } as never;
    const phone = new Pilot(core as unknown as BrowserCore, 'w1', log);
    const started = Date.now();
    await expect(phone.mouse('mouseMoved', 10, 10)).rejects.toThrow(PHONE_NO_MOUSE);
    await expect(phone.click(10, 10, 'left', 1, 0)).rejects.toThrow(PHONE_NO_MOUSE);
    await expect(phone.send('Input.dispatchDragEvent', { type: 'drop' })).rejects.toThrow(
      PHONE_NO_MOUSE,
    );
    expect(Date.now() - started).toBeLessThan(100);
    expect(calls).toEqual([]);
    // A person's page takes the mouse as before.
    await new Pilot(core as unknown as BrowserCore, 'p1', log).mouse('mouseMoved', 10, 10);
    expect(calls.map((call) => (call.params as { method: string }).method)).toEqual([
      'Input.dispatchMouseEvent',
    ]);
  });

  it('a web build with no page yet says the Device tab’s state; no page stands in for the device', async () => {
    const web: PanelDevice = { ...ANDROID, source: 'web', serial: null, pageTabId: 'w1' };
    const { devices } = devicesOf('The Device tab shows no app: its dev server is not running.');
    const { run } = panelOver(
      [],
      { a: [{ tabId: 'device', kind: 'device', shown: true, device: web }] },
      undefined,
      devices,
    );
    expect(await run('read', { tabId: 'device' })).toBe(
      'The Device tab shows no app: its dev server is not running.',
    );
    await expect(run('read', {})).rejects.toThrow(/its Device tab is looked at with tabId device/);
  });
});
