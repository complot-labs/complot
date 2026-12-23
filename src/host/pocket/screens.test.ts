import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import type { Contract } from '../../shared/contract';
import { POCKET_SCREEN, type PocketPage } from '../../shared/pocket';
import { readFrame } from '../../shared/pocket-frame';
import type { MethodName } from '../../shared/rpc/spec';
import type { LookOptions, ScreensService } from '../browser/service';
import { gateOf } from './gate';
import { PhoneLine } from './line';
import { PhoneScreens } from './screens';
import { type PhoneSide, Visit } from './visit';

/* An agent's browser on a phone: what is its page's, its phone's, and what is refused before. */

const silent = { child: () => silent, debug() {}, info() {}, warn() {}, error() {} } as never;
const JPEG = Uint8Array.from([0xff, 0xd8]);

function stand() {
  const did: string[] = [];
  const looks: LookOptions[] = [];
  let shown: PocketPage | null = { tabId: 'one' } as PocketPage;
  const hands = new Set<string>();
  let signing: string[] = [];
  const act =
    (name: string) =>
    async (by: string, tabId: string, ...more: unknown[]): Promise<never> => {
      did.push([name, by, tabId, ...more].join(' '));
      return null as never;
    };
  const browser: ScreensService = {
    look: (options) => {
      looks.push(options);
      did.push(`look ${options.profile} ${options.width}`);
      return {
        page: () => shown,
        resize: (width) => did.push(`resize ${width}`),
        ready: () => did.push('ready'),
        close: () => did.push('close'),
      };
    },
    take: (tabId, by) => {
      hands.add(by);
      did.push(`take ${by} ${tabId}`);
    },
    giveAll: (by) => {
      if (hands.delete(by)) did.push(`give ${by}`);
    },
    holds: (by) => (hands.has(by) ? 1 : 0),
    signingIn: () => signing,
    tap: act('tap'),
    scroll: act('scroll'),
    type: act('type'),
    key: act('key'),
    choose: act('choose'),
    go: act('go'),
    open: act('open'),
  };
  const held: true[] = [];
  const screens = new PhoneScreens({
    log: silent,
    onHolding: () => held.push(true),
    browser: () => browser,
    finishSignIn: async (tabId, signedIn) => did.push(`signed ${tabId} ${signedIn}`),
  });
  const sent: number[] = [];
  const told: string[] = [];
  const line = {
    picture: ({ frame }: { frame: number }) => sent.push(frame),
    tell: (topic: string) => told.push(topic),
  };
  return {
    did,
    looks,
    screens,
    held,
    drop: () => hands.clear(),
    sent,
    told,
    page: (phone = 'phone') => screens.open(phone, line),
    set: (now: { shown?: PocketPage | null; signing?: string[] }) => {
      if (now.shown !== undefined) shown = now.shown;
      if (now.signing !== undefined) signing = now.signing;
    },
  };
}

const picture = { tabId: 'one', width: 1280, height: 800, jpeg: JPEG };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('the browser a phone’s page looks at', () => {
  it('sends a picture only after the one before was drawn', () => {
    const at = stand();
    const page = at.page();
    page.look('scout', 780);
    at.looks[0]?.onFrame(picture);
    at.looks[0]?.onFrame(picture);
    expect(at.sent).toEqual([1]);
    page.seen(7);
    at.looks[0]?.onFrame(picture);
    expect(at.sent).toEqual([1]);
    page.seen(1);
    at.looks[0]?.onFrame(picture);
    expect(at.sent).toEqual([1, 2]);
    expect(at.did).toEqual(['look agent:scout 780', 'ready', 'ready']);
  });

  it('ends when it is put away, looks elsewhere or closes, and is asked for again', () => {
    const at = stand();
    const page = at.page();
    page.look('scout', 780);
    page.look('scout', 1400);
    page.look('other', 780);
    at.looks[0]?.onFrame(picture);
    at.looks[0]?.onPage();
    expect([at.sent, at.told]).toEqual([[], []]);
    page.shown(false);
    at.looks[1]?.onFrame(picture);
    expect(at.sent).toEqual([]);
    expect(at.did.filter((one) => one === 'close')).toHaveLength(2);
    expect(at.did).toContain('resize 1400');
    expect(() => page.look('scout', 780)).toThrow(/not on the phone/);
    page.shown(true);
    page.look('scout', 780);
    at.screens.closed(page);
    expect(at.did.filter((one) => one === 'close')).toHaveLength(3);
    expect(() => page.look('scout', 780)).toThrow();
  });

  it('acts on the page it is shown and on no other', async () => {
    const at = stand();
    const page = at.page();
    expect(() => page.take('one')).toThrow();
    page.look('scout', 780);
    expect(() => page.tap('two', 1, 1)).toThrow();
    expect(() => page.take('two')).toThrow();
    page.take('one');
    await page.tap('one', 1, 2);
    at.set({ shown: null });
    expect(() => page.open('one', 'example.com')).toThrow();
    expect(at.did.slice(2)).toEqual(['take phone one', 'tap phone one 1 2']);
  });
});

describe('a phone that has a page', () => {
  it('gives it back a minute after it is gone, and keeps it when it is back before', async () => {
    const at = stand();
    const page = at.page();
    page.look('scout', 780);
    page.take('one');
    at.screens.closed(page);
    await vi.advanceTimersByTimeAsync(POCKET_SCREEN.awayMs - 1000);
    const back = at.page();
    back.look('scout', 780);
    await vi.advanceTimersByTimeAsync(POCKET_SCREEN.awayMs * 2);
    expect(at.did).not.toContain('give phone');
    back.shown(false);
    await vi.advanceTimersByTimeAsync(POCKET_SCREEN.awayMs - 1000);
    expect(at.did).not.toContain('give phone');
    await vi.advanceTimersByTimeAsync(2000);
    expect(at.did).toContain('give phone');
  });

  it('gives it back at once when it is no longer let in', async () => {
    const at = stand();
    const page = at.page();
    page.look('scout', 780);
    page.take('one');
    at.screens.gone('another');
    await vi.advanceTimersByTimeAsync(0);
    expect(at.did).not.toContain('give phone');
    at.screens.closed(page);
    at.screens.gone();
    await vi.advanceTimersByTimeAsync(0);
    expect(at.did).toContain('give phone');
  });

  it('keeps the computer awake only while it has it', () => {
    const at = stand();
    const page = at.page();
    page.look('scout', 780);
    expect(at.screens.holding).toBe(false);
    page.take('one');
    expect([at.screens.holding, at.held.length]).toEqual([true, 1]);
    // The window took it.
    at.drop();
    at.looks[0]?.onPage();
    expect([at.screens.holding, at.held.length]).toEqual([false, 2]);
  });

  it('says whether the sign-in it was asked for was made, and that it was when nobody says', async () => {
    const at = stand();
    const page = at.page();
    page.look('scout', 780);
    page.take('one');
    at.set({ signing: ['one'] });
    await page.give('one', false);
    page.take('one');
    page.shown(false);
    await vi.advanceTimersByTimeAsync(POCKET_SCREEN.awayMs);
    expect(at.did.filter((one) => one.startsWith('signed'))).toEqual([
      'signed one false',
      'signed one true',
    ]);
  });
});

describe('what the gate reads of it', () => {
  const asked: unknown[] = [];
  const screen = new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...given: unknown[]) =>
          asked.push([name, given]),
    },
  );
  const run = async (method: string): Promise<unknown> => {
    if (method === 'agents.list') return [{ id: 'scout' }];
    throw new Error(`${method} was run`);
  };
  const gate = gateOf(
    new Visit({ run, phone: { screen } as unknown as PhoneSide, picturesDir: 'C:\\none' }),
    () => undefined,
  );
  const call = (method: string, params: unknown): Promise<string> =>
    gate.call(method as MethodName<Contract>, params, run).then(
      () => 'taken',
      (error: { code?: string }) => error.code ?? String(error),
    );

  it('refuses what is not a point, a key, an address or an agent of his', async () => {
    asked.length = 0;
    const tab = { tabId: 'one' };
    const wrong: [string, unknown][] = [
      ['screenLook', { agentId: 'person', width: 780 }],
      ['screenLook', { agentId: 'nobody', width: 780 }],
      ['screenLook', { agentId: '../scout', width: 780 }],
      ['screenLook', { agentId: 'scout', width: 100_000 }],
      ['screenLook', { agentId: 'scout', width: 780, tabId: 'mine' }],
      ['screenTap', { ...tab, x: -1, y: 0 }],
      ['screenTap', { ...tab, x: '1', y: 0 }],
      ['screenTap', { ...tab, x: null, y: 0 }],
      ['screenTap', { ...tab, x: 1e9, y: 0 }],
      ['screenTap', { ...tab, x: 1, y: 1, button: 'right' }],
      ['screenScroll', { ...tab, x: 1, y: 1, dx: 0, dy: 1e9 }],
      ['screenType', { ...tab, remove: 0, text: 'x'.repeat(POCKET_SCREEN.text + 1) }],
      ['screenType', { ...tab, remove: 100_000, text: '' }],
      ['screenType', { ...tab, remove: 0, text: '\0' }],
      ['screenKey', { ...tab, key: 'Control+O' }],
      ['screenKey', { ...tab, key: 'f12' }],
      ['screenGo', { ...tab, action: 'devtools' }],
      ['screenGo', { ...tab, action: 'reloadHard' }],
      ['screenOpen', { ...tab, url: 'x'.repeat(POCKET_SCREEN.address + 1) }],
      ['screenTake', { tabId: '' }],
    ];
    for (const [method, params] of wrong) {
      const said = await call(`pocket.${method}`, params);
      expect([method, params, /^(invalid_params|pocket\.not_found)$/.test(said)]).toEqual([
        method,
        params,
        true,
      ]);
    }
    expect(asked).toEqual([]);
    expect(await call('pocket.screenLook', { agentId: 'scout', width: 780 })).toBe('taken');
    expect(await call('pocket.screenKey', { ...tab, key: 'enter' })).toBe('taken');
    expect(asked).toEqual([
      ['look', ['scout', 780]],
      ['key', ['one', 'enter']],
    ]);
  });

  it('leaves the window’s own ways to a page closed', async () => {
    for (const method of ['tabs', 'open', 'navigate', 'takeOver', 'handBack', 'devtools', 'find']) {
      expect(await call(`browser.${method}`, {})).toBe('pocket.closed');
    }
  });
});

describe('the pictures on the socket', () => {
  it('leave as bytes, are answered by their number, and wait for no phone put away', () => {
    const sent: unknown[] = [];
    const hear: ((data: Buffer, binary: boolean) => void)[] = [];
    const socket = {
      bufferedAmount: 0,
      on: (event: string, handler: never) => {
        if (event === 'message') hear.push(handler);
      },
      send: (data: unknown) => sent.push(data),
      ping: () => undefined,
      close: () => undefined,
      terminate: () => undefined,
    } as unknown as WebSocket;
    const heard: unknown[] = [];
    const line = new PhoneLine(socket, {
      keeps: () => false,
      onNonsense: (reason) => heard.push(reason),
      onSeen: (frame) => heard.push(frame),
      onShown: (shown) => heard.push(shown),
    });
    const say = (text: string, binary = false): void => hear[0]?.(Buffer.from(text), binary);
    const head = { frame: 1, tabId: 'one', width: 1280, height: 800 };
    line.picture(head, JPEG);
    const read = readFrame(new Uint8Array(sent[0] as Uint8Array).buffer);
    expect(read?.head).toEqual(head);
    expect([...(read?.picture ?? [])]).toEqual([...JPEG]);
    say('{"kind":"seen","frame":1}');
    say('{"kind":"seen","frame":"1"}');
    say('{"kind":"away"}');
    line.picture(head, JPEG);
    expect(sent).toHaveLength(1);
    say('{"kind":"back"}');
    say('bytes of its own', true);
    expect(heard).toEqual([1, false, true, 'not text']);
  });
});
