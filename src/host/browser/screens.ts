import type { Logger } from '../../node/log';
import {
  addressKind,
  type EngineTab,
  normalizeAddress,
  type PreviewAction,
  type ProfileId,
} from '../../shared/browser';
import type { PocketField, PocketKey, PocketPage } from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import type { BrowserCore } from './core';
import type { Pilot } from './pilot';
import { CHOOSE, FIELD_AT, FIELD_NOW, type FoundField } from './screen-page';
import type { LookOptions, ScreenLook, ScreensService } from './service';

/**
 * Agents' pages looked at and used from a paired phone. What a phone sees of one is a picture
 * main made and a few words of its tab; what it does reaches the page only while that page is in
 * its hands, checked again as each act begins. The page's own words (its title, a list's options)
 * are cut and go out as text.
 */

/** Acts that wait on one page before more are refused: a page that hangs is not written to. */
const WAITING = 40;
const OPTIONS = 300;

const notHeld = (): RpcError =>
  new RpcError('pocket.not_held', 'The page is not in this phone’s hands');

const cut = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);

/** The address without a sign-in in it. */
export function shownAddress(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.username = '';
    parsed.password = '';
    return parsed.href.slice(0, 2000);
  } catch {
    return '';
  }
}

/** What is written in a browser's address on a phone: the web, and nothing of this computer. */
export function webAddress(written: string): string {
  const url = normalizeAddress(written);
  const bad = (): never => {
    throw new RpcError('pocket.bad_address', 'That is not an address of the web');
  };
  if (url === null || url === 'about:blank') return bad();
  const { hostname, username, password } = new URL(url);
  if (username !== '' || password !== '') return bad();
  const kind = addressKind(hostname);
  return kind === 'loopback' || kind === 'private' ? bad() : url;
}

interface Open {
  readonly id: string;
  readonly options: LookOptions;
  width: number;
  /** The page in front, for it. */
  tabId: string | null;
  /** Its pictures come: main follows it. */
  drawn: boolean;
  /** What `page()` last said, to say only what changed. */
  said: string;
}

export interface ScreensOptions {
  readonly core: BrowserCore;
  readonly log: Logger;
  readonly pilot: (tabId: string) => Pilot;
}

export class Screens implements ScreensService {
  readonly #o: ScreensOptions;
  readonly #looks = new Map<string, Open>();
  /** The pages each phone has, in the order it got them. */
  readonly #hands = new Map<string, string[]>();
  readonly #acts = new Map<string, { last: Promise<unknown>; waiting: number }>();
  /** Whether main keeps what a held page does inside it: no act goes before it does. */
  readonly #kept = new Map<string, Promise<boolean>>();
  /** The kind of field pressed last on each page, where a letter is typed by its key. */
  readonly #byKeys = new Set<string>();
  #next = 1;

  constructor(options: ScreensOptions) {
    this.#o = options;
  }

  // ------------------------------------------------------------- looking

  look(options: LookOptions): ScreenLook {
    if (!options.profile.startsWith('agent:')) {
      throw new RpcError('invalid_params', 'Only an agent’s browser is shown');
    }
    if (!this.#o.core.available) {
      throw new RpcError('browser.unavailable', 'The browser runs only inside the app');
    }
    const open: Open = {
      id: `look-${this.#next++}`,
      options,
      width: options.width,
      tabId: null,
      drawn: false,
      said: '',
    };
    this.#looks.set(open.id, open);
    this.#point(open);
    open.said = JSON.stringify(this.#page(open));
    const closed = (): boolean => !this.#looks.has(open.id);
    return {
      page: () => this.#page(open),
      resize: (width) => {
        if (closed()) return;
        open.width = width;
        if (open.tabId !== null && open.drawn) this.#follow(open, open.tabId);
      },
      ready: () => {
        if (closed() || !open.drawn) return;
        void this.#o.core.call('screenReady', { lookId: open.id }).catch(() => undefined);
      },
      close: () => {
        if (!this.#looks.delete(open.id) || !open.drawn) return;
        void this.#o.core.call('screenLeave', { lookId: open.id }).catch(() => undefined);
      },
    };
  }

  /** A picture main made for a look. */
  frame(picture: {
    readonly lookId: string;
    readonly tabId: string;
    readonly data: string;
    readonly width: number;
    readonly height: number;
  }): void {
    const open = this.#looks.get(picture.lookId);
    if (open === undefined || !open.drawn) return;
    const { tabId, width, height } = picture;
    if (open.tabId !== tabId || width <= 0 || height <= 0) {
      // Of the page before: the one now in front is still to come.
      void this.#o.core.call('screenReady', { lookId: open.id }).catch(() => undefined);
      return;
    }
    const jpeg = Buffer.from(picture.data, 'base64');
    open.options.onFrame({ tabId, width, height, jpeg });
  }

  acted(tabId: string, action: PreviewAction): void {
    const { kind, x, y } = action;
    for (const open of this.#looks.values()) {
      if (open.tabId !== tabId) continue;
      open.options.onActed({ tabId, kind, x, y, label: cut(action.label, 200) });
    }
  }

  /** Something of a tab changed, or it closed (`null`). */
  changed(tabId: string, tab: EngineTab | null): void {
    if (tab === null) this.#gone(tabId);
    else if (tab.openedBy === 'page' && tab.openerId !== null) this.#opened(tab);
    for (const open of this.#looks.values()) {
      this.#point(open);
      const page = JSON.stringify(this.#page(open));
      if (page === open.said) continue;
      open.said = page;
      open.options.onPage();
    }
  }

  // --------------------------------------------------------------- the hold

  take(tabId: string, by: string): void {
    const { core } = this.#o;
    const tab = core.engineTab(tabId);
    if (tab === null || !tab.profile.startsWith('agent:') || tab.openedBy === 'watch') {
      throw new RpcError('pocket.not_found', 'That page is not open');
    }
    const holder = core.holder(tabId);
    if (holder === by) return;
    if (holder !== null) throw new RpcError('pocket.taken', 'Someone else has the page');
    core.takeOver(tabId, false, by);
  }

  giveAll(by: string): void {
    for (const tabId of [...(this.#hands.get(by) ?? [])]) {
      if (this.#o.core.holder(tabId) === by) this.#o.core.handBack(tabId, null);
    }
  }

  holds(by: string): number {
    return this.#hands.get(by)?.length ?? 0;
  }

  signingIn(by: string): readonly string[] {
    return (this.#hands.get(by) ?? []).filter((id) => this.#o.core.get(id)?.signIn === true);
  }

  /** The hold of a page is another's now (`null`: the agent has it again). Said by the core. */
  held(tabId: string, by: string | null): void {
    for (const [phone, tabs] of this.#hands) {
      if (phone === by || !tabs.includes(tabId)) continue;
      const left = tabs.filter((id) => id !== tabId);
      if (left.length === 0) this.#hands.delete(phone);
      else this.#hands.set(phone, left);
      this.#limits(tabId, false);
    }
    if (by === null || by === WINDOW || this.#hands.get(by)?.includes(tabId) === true) return;
    this.#hands.set(by, [...(this.#hands.get(by) ?? []), tabId]);
    this.#limits(tabId, true);
  }

  /** While a phone has it, what the page does stays in the page (`screenHold` in main). */
  #limits(tabId: string, on: boolean): void {
    this.#byKeys.delete(tabId);
    this.#kept.delete(tabId);
    const { core, log } = this.#o;
    if (core.engineTab(tabId) === null) return;
    const pilot = this.#o.pilot(tabId);
    if (!on) {
      void core.call('screenHold', { tabId, on }).catch(() => undefined);
      void files(pilot, false).catch(() => undefined);
      void pilot.keepInside(false).catch(() => undefined);
      return;
    }
    const kept = Promise.all([core.call('screenHold', { tabId, on }), pilot.keepInside(true)]);
    this.#kept.set(
      tabId,
      kept.then(
        () => true,
        (error: unknown) => {
          log.warn('a page’s hold did not reach the browser', { tab: tabId, error: String(error) });
          return false;
        },
      ),
    );
  }

  // ---------------------------------------------------------------- the acts

  tap(by: string, tabId: string, x: number, y: number): Promise<PocketField | null> {
    return this.#act(by, tabId, async (pilot, tab) => {
      const [left, top] = [x / tab.zoom, y / tab.zoom];
      const under = await pilot.evaluate<FoundField | null>(
        `(${FIELD_AT})(${left}, ${top}, ${OPTIONS})`,
      );
      if (under?.kind === 'outside') {
        throw new RpcError('invalid_params', 'That is not on the page');
      }
      // Its own list opens in a window of its own, on the computer: the phone draws it instead.
      if (under?.kind === 'list') return fieldOf(under);
      if (under?.kind !== 'picker') {
        await files(pilot, true);
        await pilot.click(left, top, 'left', 1, 0);
      }
      return this.#field(tabId, pilot);
    });
  }

  scroll(by: string, tabId: string, x: number, y: number, dx: number, dy: number): Promise<void> {
    return this.#act(by, tabId, async (pilot, tab) => {
      await pilot.mouse('mouseWheel', x / tab.zoom, y / tab.zoom, { deltaX: dx, deltaY: dy });
    });
  }

  type(by: string, tabId: string, remove: number, text: string): Promise<void> {
    return this.#act(by, tabId, async (pilot) => {
      for (let at = 0; at < remove; at++) await pilot.press('Backspace');
      if (text === '') return;
      if (!this.#byKeys.has(tabId)) return pilot.insertText(text);
      // A date takes its digits one by one, from the keys alone.
      for (const digit of text.replace(/\D/g, '').slice(0, 20)) await pilot.press(digit);
    });
  }

  key(by: string, tabId: string, key: PocketKey): Promise<PocketField | null> {
    return this.#act(by, tabId, async (pilot) => {
      await files(pilot, true);
      await pilot.press(key);
      return this.#field(tabId, pilot);
    });
  }

  choose(by: string, tabId: string, index: number): Promise<void> {
    return this.#act(by, tabId, async (pilot) => {
      const chosen = await pilot.evaluate<boolean>(`(${CHOOSE})(${index})`);
      if (chosen !== true) throw new RpcError('pocket.not_found', 'That list is no longer there');
    });
  }

  go(by: string, tabId: string, action: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> {
    return this.#act(by, tabId, () => this.#o.core.call('go', { tabId, action }));
  }

  open(by: string, tabId: string, url: string): Promise<void> {
    const address = webAddress(url);
    return this.#act(by, tabId, () => this.#o.core.call('navigate', { tabId, url: address }));
  }

  /** One at a time on a page, in their order, each only if the page is still in those hands. */
  #act<T>(
    by: string,
    tabId: string,
    act: (pilot: Pilot, tab: EngineTab) => Promise<T>,
  ): Promise<T> {
    const { core } = this.#o;
    if (core.holder(tabId) !== by) return Promise.reject(notHeld());
    const line = this.#acts.get(tabId) ?? { last: Promise.resolve(), waiting: 0 };
    if (line.waiting >= WAITING) {
      return Promise.reject(new RpcError('pocket.busy', 'The page does not answer'));
    }
    this.#acts.set(tabId, line);
    line.waiting++;
    const run = line.last.then(async () => {
      const tab = core.engineTab(tabId);
      const kept = await this.#kept.get(tabId);
      if (tab === null || core.holder(tabId) !== by) throw notHeld();
      try {
        if (kept !== true) throw new Error('not held in main');
        return await act(this.#o.pilot(tabId), tab);
      } catch (error) {
        if (error instanceof RpcError && /^(?:pocket\.|invalid_params$)/.test(error.code)) {
          throw error;
        }
        // What the page or its debugger said may hold words of the page: not logged, not told.
        this.#o.log.info('an act of a phone did not reach the page', { tab: tabId });
        throw new RpcError('pocket.page', 'The page did not take it');
      }
    });
    line.last = run.catch(() => undefined);
    return run.finally(() => {
      line.waiting--;
      if (line.waiting === 0 && this.#acts.get(tabId) === line) this.#acts.delete(tabId);
    });
  }

  async #field(tabId: string, pilot: Pilot): Promise<PocketField | null> {
    const found = await pilot.focused<FoundField>(`(${FIELD_NOW})()`).catch(() => null);
    if (found?.kind === 'picker') this.#byKeys.add(tabId);
    else this.#byKeys.delete(tabId);
    return found === null ? null : fieldOf(found);
  }

  // --------------------------------------------------------------- which page

  /** What a look shows: the page in its phone's hands, else the one in front of the browser. */
  #target({ options }: Open): EngineTab | null {
    const { core } = this.#o;
    const mine = (this.#hands.get(options.by) ?? [])
      .map((id) => core.engineTab(id))
      .filter((tab) => tab?.profile === options.profile)
      .at(-1);
    if (mine) return mine;
    const front = core.front(options.profile);
    if (front !== null) return core.engineTab(front);
    return pagesOf(core, options.profile).at(-1) ?? null;
  }

  #point(open: Open): void {
    const tabId = this.#target(open)?.id ?? null;
    const drawn = tabId !== null && !this.#private(tabId);
    if (tabId === open.tabId && drawn === open.drawn) return;
    const before = open.drawn;
    open.tabId = tabId;
    open.drawn = drawn;
    if (tabId !== null && drawn) this.#follow(open, tabId);
    else if (before) {
      void this.#o.core.call('screenLeave', { lookId: open.id }).catch(() => undefined);
    }
  }

  /** The person signs in there, at the computer: what they do is not shown to whoever has a phone. */
  #private(tabId: string): boolean {
    const { core } = this.#o;
    return core.holder(tabId) === WINDOW && core.get(tabId)?.signIn === true;
  }

  #follow(open: Open, tabId: string): void {
    const params = { lookId: open.id, tabId, width: open.width };
    void this.#o.core.call('screenLook', params).then(
      () => {
        // The phone waits for a picture already: one of the page now in front.
        if (this.#looks.get(open.id) !== open || open.tabId !== tabId || !open.drawn) return;
        return this.#o.core.call('screenReady', { lookId: open.id });
      },
      () => this.#o.log.info('a page could not be shown to a phone', { tab: tabId }),
    );
  }

  #page(open: Open): PocketPage | null {
    const { core } = this.#o;
    const tab = open.tabId === null ? null : core.get(open.tabId);
    if (tab === null) return null;
    const holder = core.holder(tab.id);
    return {
      tabId: tab.id,
      url: tab.url === 'about:blank' ? '' : shownAddress(tab.url),
      title: cut(tab.title, 300),
      loading: tab.loading,
      canGoBack: tab.canGoBack,
      canGoForward: tab.canGoForward,
      failed: tab.crashed ? 'ERR_CRASHED' : tab.loading ? null : (tab.error?.description ?? null),
      holder:
        holder === null
          ? 'agent'
          : holder === open.options.by
            ? 'me'
            : holder === WINDOW
              ? 'computer'
              : 'phone',
      request: tab.request === null ? null : cut(tab.request.reason, 1000),
      signIn: tab.signIn === true,
      action: tab.agent?.action == null ? null : cut(tab.agent.action, 200),
    };
  }

  /** A page that one in a phone's hands opened is in the same hands, and in front of it. */
  #opened(tab: EngineTab): void {
    const { core } = this.#o;
    const by = tab.openerId === null ? null : core.holder(tab.openerId);
    if (by === null || by === WINDOW || core.holder(tab.id) !== null) return;
    if (this.#hands.get(by)?.at(-1) !== tab.openerId) return;
    core.takeOver(tab.id, false, by);
  }

  #gone(tabId: string): void {
    this.#acts.delete(tabId);
    this.#byKeys.delete(tabId);
    this.held(tabId, null);
  }
}

/**
 * A press that would have the computer ask for a file asks nobody. Said again before each one: the
 * page may have gone to another process since.
 */
async function files(pilot: Pilot, held: boolean): Promise<void> {
  await pilot.send('Page.setInterceptFileChooserDialog', { enabled: held });
}

/** Who holds a page when it is the person at the computer. */
export const WINDOW = 'window';

function pagesOf(core: BrowserCore, profile: ProfileId): EngineTab[] {
  return core
    .listSync()
    .filter((tab) => tab.profile === profile && tab.openedBy !== 'watch')
    .sort((a, b) => a.createdAt - b.createdAt);
}

function fieldOf(found: FoundField): PocketField | null {
  switch (found.kind) {
    case 'list':
      return {
        kind: 'list',
        options: found.options.slice(0, OPTIONS).map((option) => cut(String(option), 200)),
        chosen: Number.isInteger(found.chosen) ? found.chosen : -1,
      };
    case 'text':
      return {
        kind: 'text',
        keyboard: found.keyboard,
        multiline: found.multiline === true,
        secret: found.secret === true,
      };
    case 'picker':
      return { kind: 'text', keyboard: 'numeric', multiline: false, secret: false };
    default:
      return null;
  }
}
