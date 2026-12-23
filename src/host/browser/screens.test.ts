import { afterEach, describe, expect, it } from 'vitest';
import type { EngineTab } from '../../shared/browser';
import type { PocketActed } from '../../shared/pocket';
import { type Database, openDatabase } from '../kernel/database';
import { runMigrations } from '../kernel/migrations';
import { BrowserCore } from './core';
import type { EngineClient } from './engine-link';
import type { Pilot } from './pilot';
import { Screens, shownAddress, webAddress } from './screens';
import type { ScreenPicture } from './service';
import { browserMigrations, SiteRules } from './sites';

/* Agents' pages in a phone's hands (`screens.ts`): which one, whose, and what never reaches it. */

const silent = { child: () => silent, debug() {}, info() {}, warn() {}, error() {} } as never;
const open: Database[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

const page = (id: string, more: Partial<EngineTab> = {}): EngineTab => ({
  id,
  profile: 'agent:scout',
  url: `https://${id}.example/`,
  title: id,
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
  openedBy: 'agent',
  createdAt: 1,
  ...more,
});

async function browser(...tabs: EngineTab[]) {
  const db = openDatabase(':memory:');
  open.push(db);
  runMigrations(db, [{ domain: 'browser', migrations: browserMigrations }], silent);
  const handlers = new Map<string, (payload: unknown) => void>();
  const calls: [string, unknown][] = [];
  let failing = '';
  let connect: (status: string) => void = () => undefined;
  let screens: Screens | undefined;
  const core = new BrowserCore({
    engine: {
      on: (topic: string, handler: (payload: unknown) => void) => handlers.set(topic, handler),
      onStatus: (listener: (status: string) => void) => {
        connect = listener;
      },
      call: async (method: string, params: unknown) => {
        if (method === 'engine.tabs') return tabs;
        calls.push([method.slice(7), params]);
        if (method === `engine.${failing}`) throw new Error('main did not');
        return undefined;
      },
    } as unknown as EngineClient,
    sites: new SiteRules(db),
    log: silent,
    emit: (event, payload) => {
      if (event === 'tabChanged') {
        const { id } = payload as { id: string };
        screens?.changed(id, core.engineTab(id));
      } else if (event === 'tabClosed') {
        screens?.changed((payload as { tabId: string }).tabId, null);
      }
    },
    holdChanged: (tabId, by) => screens?.held(tabId, by),
    screenFrame: (picture) => screens?.frame(picture),
    screenActed: ({ tabId, action }) => screens?.acted(tabId, action),
  });
  const did: string[] = [];
  /** What the page's script answers, by the first words of what is asked. */
  let under: unknown = null;
  let field: unknown = null;
  let hang: Promise<void> = Promise.resolve();
  const pilot = (tabId: string) =>
    ({
      send: async (method: string, params: unknown) =>
        did.push(`${tabId} ${method} ${JSON.stringify(params)}`),
      keepInside: async () => undefined,
      evaluate: async (asked: string) => (asked.endsWith('(1)') ? true : under),
      focused: async () => field,
      click: async (x: number, y: number) => {
        await hang;
        did.push(`${tabId} click ${x} ${y}`);
      },
      mouse: async (_type: string, x: number, y: number, more: unknown) =>
        did.push(`${tabId} wheel ${x} ${y} ${JSON.stringify(more)}`),
      press: async (key: string) => did.push(`${tabId} press ${key}`),
      insertText: async (text: string) => did.push(`${tabId} write ${text}`),
    }) as unknown as Pilot;
  screens = new Screens({ core, log: silent, pilot });
  connect('connected');
  await core.whenSynced();
  const say = (topic: string, payload: unknown): void => handlers.get(`engine.${topic}`)?.(payload);
  const heard = { pages: 0, pictures: [] as ScreenPicture[], acts: [] as PocketActed[] };
  const look = (by = 'phone', profile = 'agent:scout' as const) =>
    (screens as Screens).look({
      profile,
      by,
      width: 780,
      onFrame: (picture) => heard.pictures.push(picture),
      onPage: () => {
        heard.pages++;
      },
      onActed: (acted) => heard.acts.push(acted),
    });
  return {
    core,
    screens,
    calls,
    did,
    say,
    heard,
    look,
    fail: (method: string) => {
      failing = method;
    },
    /** What was asked of main has left. */
    told: () => new Promise((done) => setTimeout(done, 5)),
    said: (method: string) => calls.filter(([name]) => name === method).map(([, params]) => params),
    set: (now: { under?: unknown; field?: unknown; hang?: Promise<void> }) => {
      if ('under' in now) under = now.under;
      if ('field' in now) field = now.field;
      if (now.hang !== undefined) hang = now.hang;
    },
  };
}

const code = async (run: Promise<unknown>): Promise<string> =>
  run.then(
    () => 'done',
    (error: { code?: string }) => error.code ?? 'other',
  );
const codeOf = (run: () => unknown): string => {
  try {
    run();
    return 'done';
  } catch (error) {
    return (error as { code?: string }).code ?? 'other';
  }
};

describe('what a phone is shown', () => {
  it('is the page in front of that agent’s browser, and no other', async () => {
    const at = await browser(
      page('mine', { profile: 'person' }),
      page('other', { profile: 'agent:other', createdAt: 9 }),
      page('first'),
      page('last', { createdAt: 2 }),
      page('watched', { openedBy: 'watch', createdAt: 3 }),
    );
    expect(at.look().page()?.tabId).toBe('last');
    at.core.agentActing(
      'first',
      { sessionKey: 's', label: 'Scout', unrestricted: false },
      'Reading',
    );
    const look = at.look();
    expect(look.page()).toMatchObject({ tabId: 'first', holder: 'agent', action: 'Reading' });
    expect(codeOf(() => at.look('phone', 'person' as never))).toBe('invalid_params');
    expect(codeOf(() => at.look('phone', 'device' as never))).toBe('invalid_params');
    for (const tab of ['mine', 'watched', 'none']) {
      expect(codeOf(() => at.screens.take(tab, 'phone'))).toBe('pocket.not_found');
    }
    await at.told();
    expect(at.said('screenLook').map((one) => (one as { tabId: string }).tabId)).toEqual([
      'last',
      'first',
      'first',
    ]);
  });

  it('is told when that changes, once, and gets the pictures of the page in front alone', async () => {
    const at = await browser(page('one'));
    const look = at.look();
    await at.told();
    const lookId = (at.said('screenLook')[0] as { lookId: string }).lookId;
    const picture = { lookId, data: 'AQID', width: 1280, height: 800 };
    at.say('screenFrame', { ...picture, tabId: 'one' });
    expect(at.heard.pictures).toHaveLength(1);
    at.say('tab', page('one', { title: 'New' }));
    at.say('tab', page('one', { title: 'New' }));
    expect(at.heard.pages).toBe(1);
    at.say('tab', page('two', { createdAt: 5 }));
    expect(look.page()?.tabId).toBe('two');
    at.say('screenFrame', { ...picture, tabId: 'one' });
    expect(at.heard.pictures).toHaveLength(1);
    const action = { kind: 'click' as const, x: 4, y: 5, box: null, label: 'Click\n“Go”' };
    at.say('screenActed', { tabId: 'one', action });
    at.say('screenActed', { tabId: 'two', action });
    expect(at.heard.acts).toEqual([
      { tabId: 'two', kind: 'click', x: 4, y: 5, label: 'Click “Go”' },
    ]);
    look.close();
    at.say('screenFrame', { ...picture, tabId: 'two' });
    at.say('tab', page('two', { title: 'Later' }));
    expect([at.heard.pictures.length, at.heard.pages]).toEqual([1, 2]);
    await at.told();
    expect(at.said('screenLeave')).toEqual([{ lookId }]);
  });

  it('is not shown a page the person signs in on at the computer', async () => {
    const at = await browser(page('one'));
    const look = at.look();
    await at.told();
    const { lookId } = at.said('screenLook')[0] as { lookId: string };
    const picture = { lookId, tabId: 'one', data: 'AQID', width: 1280, height: 800 };
    at.core.takeOver('one', true);
    await at.told();
    expect(look.page()).toMatchObject({ holder: 'computer', signIn: true });
    at.say('screenFrame', picture);
    look.ready();
    expect(at.heard.pictures).toEqual([]);
    expect(at.said('screenLeave')).toHaveLength(1);
    at.core.handBack('one', null);
    await at.told();
    expect(at.said('screenLook')).toHaveLength(2);
    at.say('screenFrame', picture);
    expect(at.heard.pictures).toHaveLength(1);
  });

  it('has no sign-in in its address', () => {
    expect(shownAddress('https://ana:secret@example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(shownAddress('nonsense')).toBe('');
  });
});

describe('a page in a phone’s hands', () => {
  it('is one holder’s at a time, and the window’s whenever it takes it', async () => {
    const at = await browser(page('one'));
    const look = at.look();
    at.screens.take('one', 'phone');
    expect(look.page()?.holder).toBe('me');
    expect(at.look('another').page()?.holder).toBe('phone');
    expect(at.core.get('one')).toMatchObject({ held: true, onPhone: true });
    expect(codeOf(() => at.screens.take('one', 'another'))).toBe('pocket.taken');
    // The person at the computer takes it: the phone is told, and does nothing more there.
    at.core.takeOver('one');
    expect(look.page()?.holder).toBe('computer');
    expect(at.core.get('one')?.onPhone).toBeUndefined();
    expect(at.screens.holds('phone')).toBe(0);
    expect(await code(at.screens.tap('phone', 'one', 1, 1))).toBe('pocket.not_held');
    expect(codeOf(() => at.screens.take('one', 'phone'))).toBe('pocket.taken');
    // And a phone that lost it gives nothing back in its place.
    at.screens.giveAll('phone');
    expect(at.core.held('one')).toBe(true);
    await at.told();
    expect(at.said('screenHold')).toEqual([
      { tabId: 'one', on: true },
      { tabId: 'one', on: false },
    ]);
  });

  it('lets the agent go on when it is given back', async () => {
    const at = await browser(page('one'));
    at.look();
    at.screens.take('one', 'phone');
    const free = at.core.whenFree('one', 60_000, new AbortController().signal);
    at.screens.giveAll('phone');
    expect(await free).toBe(true);
    expect(at.core.held('one')).toBe(false);
  });

  it('takes nothing from a phone that has not got it, nor from one that lost it meanwhile', async () => {
    const at = await browser(page('one'), page('two', { createdAt: 2 }));
    const { screens } = at;
    const all = (tab: string) =>
      Promise.all([
        code(screens.tap('phone', tab, 1, 1)),
        code(screens.scroll('phone', tab, 1, 1, 0, 9)),
        code(screens.type('phone', tab, 0, 'x')),
        code(screens.key('phone', tab, 'enter')),
        code(screens.choose('phone', tab, 0)),
        code(screens.go('phone', tab, 'back')),
        code(screens.open('phone', tab, 'example.com')),
      ]);
    expect(new Set(await all('one'))).toEqual(new Set(['pocket.not_held']));
    screens.take('one', 'phone');
    expect(new Set(await all('two'))).toEqual(new Set(['pocket.not_held']));
    let go = (): void => undefined;
    at.set({
      hang: new Promise((done) => {
        go = done;
      }),
    });
    const first = code(screens.tap('phone', 'one', 5, 6));
    const second = code(screens.type('phone', 'one', 0, 'secret'));
    at.core.takeOver('one');
    go();
    await first;
    expect(await second).toBe('pocket.not_held');
    expect(at.did.filter((one) => one.includes('write'))).toEqual([]);
  });

  it('has what it opens in the same hands, and nothing the agent opens', async () => {
    const at = await browser(page('one'));
    const look = at.look();
    at.screens.take('one', 'phone');
    at.say('tab', page('child', { openedBy: 'page', openerId: 'one', createdAt: 2 }));
    expect(look.page()).toMatchObject({ tabId: 'child', holder: 'me' });
    at.say('tab', page('elsewhere', { openedBy: 'agent', createdAt: 3 }));
    expect(look.page()?.tabId).toBe('child');
    at.say('closed', { tabId: 'child', profile: 'agent:scout' });
    expect(look.page()).toMatchObject({ tabId: 'one', holder: 'me' });
    at.screens.giveAll('phone');
    expect(at.core.holder('one')).toBeNull();
  });

  it('answers a press with what the phone brings up, and never the computer', async () => {
    const at = await browser(page('one', { zoom: 2 }));
    at.screens.take('one', 'phone');
    at.set({ field: { kind: 'text', keyboard: 'email', multiline: false, secret: false } });
    expect(await at.screens.tap('phone', 'one', 100, 60)).toMatchObject({ keyboard: 'email' });
    // A file the page asks for by that press is asked of nobody.
    expect(at.did).toEqual([
      'one Page.setInterceptFileChooserDialog {"enabled":true}',
      'one click 50 30',
    ]);
    const presses = at.did.length;
    at.set({ under: { kind: 'list', options: ['A\n', 7], chosen: 0 } });
    expect(await at.screens.tap('phone', 'one', 1, 1)).toEqual({
      kind: 'list',
      options: ['A', '7'],
      chosen: 0,
    });
    await at.screens.choose('phone', 'one', 1);
    at.set({ under: { kind: 'outside' } });
    expect(await code(at.screens.tap('phone', 'one', 9000, 1))).toBe('invalid_params');
    // A date: its picker is not opened, and its digits are pressed.
    at.set({ under: { kind: 'picker' }, field: { kind: 'picker' } });
    expect(await at.screens.tap('phone', 'one', 1, 1)).toMatchObject({ keyboard: 'numeric' });
    expect(at.did).toHaveLength(presses);
    await at.screens.type('phone', 'one', 1, '2-4');
    expect(at.did.slice(presses)).toEqual(['one press Backspace', 'one press 2', 'one press 4']);
  });

  it('takes nothing where main does not keep what the page does inside it', async () => {
    const at = await browser(page('one'));
    at.fail('screenHold');
    at.screens.take('one', 'phone');
    expect(await code(at.screens.tap('phone', 'one', 1, 1))).toBe('pocket.page');
    expect(await code(at.screens.open('phone', 'one', 'example.com'))).toBe('pocket.page');
    expect(at.did).toEqual([]);
    expect(at.said('navigate')).toEqual([]);
  });

  it('goes to the web alone', async () => {
    expect(webAddress('example.com/a')).toBe('https://example.com/a');
    const refused = [
      '',
      'about:blank',
      'two words',
      'javascript:alert(1)',
      'file:///C:/Windows/win.ini',
      'data:text/html,x',
      'chrome://settings',
      'app://complot/index.html',
      'view-source:https://example.com',
      'C:\\Users',
      'localhost:3000',
      'http://127.0.0.1:5173/',
      'http://127.1/',
      'http://2130706433/',
      'http://[::1]/',
      'http://[::ffff:127.0.0.1]/',
      'http://[::ffff:192.168.1.1]/',
      'http://localhost./',
      'http://192.168.1.1',
      'http://169.254.169.254/latest',
      'https://ana:secret@example.com',
    ];
    for (const written of refused) {
      expect([written, codeOf(() => webAddress(written))]).toEqual([written, 'pocket.bad_address']);
    }
    const at = await browser(page('one'));
    at.screens.take('one', 'phone');
    await at.screens.open('phone', 'one', 'example.com');
    expect(at.said('navigate')).toEqual([{ tabId: 'one', url: 'https://example.com/' }]);
  });
});
