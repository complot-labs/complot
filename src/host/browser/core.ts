import type { Logger } from '../../node/log';
import type {
  BrowserDomain,
  BrowserEngineContract,
  BrowserTab,
  EngineTab,
  KeptTab,
  ProfileId,
  TabAgent,
} from '../../shared/browser';
import { RpcError } from '../../shared/rpc/errors';
import { ToolError } from '../tools/types';
import type { EngineClient } from './engine-link';
import type { KeptAsk } from './kept-asks';
import { WINDOW } from './screens';
import type { LapsedPage } from './service';
import { type SiteRules, twinOrigins } from './sites';

type Events = BrowserDomain['events'];
type EngineEvents = BrowserEngineContract['engine']['events'];
type EngineMethods = BrowserEngineContract['engine']['methods'];

/** How long the indicator stays lit after an agent's last action. */
const AGENT_LINGER_MS = 4000;
/** How long an unseen tab keeps running at full speed after an agent's last action. */
const DRIVE_LINGER_MS = 8000;

interface Hold {
  held: boolean;
  /** Who holds it: the person at the computer (`WINDOW`), or a phone of theirs, by its id. */
  by: string;
  request: { reason: string; at: number; lapsed?: true } | null;
  /** The ask came back after the app was closed, until the person settles it: no call waits. */
  lapsed: KeptAsk | null;
  /** The person was asked to sign in on it (by an agent or by Connect) and has not handed it back. */
  signIn: boolean;
  /** Resolved when the person hands the page back (with their note) or declines a request. */
  waiters: Set<(outcome: HandBack) => void>;
}

export type HandBack =
  | { readonly kind: 'handedBack'; readonly note: string | null }
  | { readonly kind: 'dismissed' }
  | { readonly kind: 'closed' };

export interface CoreOptions {
  readonly engine: EngineClient | null;
  readonly sites: SiteRules;
  readonly log: Logger;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  /**
   * The agents' tabs kept from before a quit (`kept-tabs.ts`): brought back, asleep, when the
   * engine is first reached; `started` once they are (changes are written from then on).
   */
  readonly kept?: {
    readonly toRestore: (open: ReadonlySet<string>) => readonly KeptTab[];
    readonly started: () => void;
  };
  /** What agents ask the person to take over, kept until they answer (`kept-asks.ts`). */
  readonly asks?: {
    readonly list: () => readonly KeptAsk[];
    readonly add: (ask: KeptAsk) => void;
    readonly remove: (tabId: string) => void;
  };
  /** The person settled an ask that came back after the app was closed. */
  readonly lapsedSettled?: (page: LapsedPage) => void;
  /** A page is in other hands now; null: its agent's. */
  readonly holdChanged?: (tabId: string, by: string | null) => void;
  /** What main says of the pages phones look at. */
  readonly screenFrame?: (picture: EngineEvents['screenFrame']) => void;
  readonly screenActed?: (acted: EngineEvents['screenActed']) => void;
}

/** How long a list of the tabs waits for the engine to be reached (and its kept tabs back). */
const FIRST_SYNC_MS = 5000;

/**
 * The browser as the host knows it: a mirror of the engine's tabs plus what
 * only the host decides — who holds a page, what an agent asked for, which
 * agent is acting now. Every engine call goes through {@link BrowserCore.call}.
 */
export class BrowserCore {
  readonly #o: CoreOptions;
  readonly #tabs = new Map<string, EngineTab>();
  readonly #holds = new Map<string, Hold>();
  readonly #agents = new Map<string, TabAgent>();
  readonly #agentTimers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #driveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Tabs main runs at full speed for an agent. */
  readonly #driving = new Set<string>();
  readonly #cdpListeners = new Set<(event: EngineEvents['cdp']) => void>();
  readonly #tabListeners = new Set<(tab: EngineTab | null, tabId: string) => void>();
  readonly #detachListeners = new Set<(tabId: string) => void>();
  /** The page in front of each agent's browser: the one its agent used last. */
  readonly #front = new Map<ProfileId, string>();
  #ready: Promise<void> | null = null;
  /** The first sync with the engine, the kept tabs brought back with it. */
  #first: Promise<void> = Promise.resolve();
  #synced = true;
  #restored = false;
  /** The app closes: what ends from now on was not the person's doing. */
  #stopped = false;

  constructor(options: CoreOptions) {
    this.#o = options;
    const engine = options.engine;
    if (engine === null) return;
    this.#synced = false;
    let firstDone = (): void => undefined;
    this.#first = new Promise<void>((resolve) => {
      firstDone = () => {
        this.#synced = true;
        resolve();
      };
    });
    engine.on('engine.tab', (tab) => this.#upsert(tab));
    engine.on('engine.closed', ({ tabId, profile }) => this.#closed(tabId, profile));
    engine.on('engine.cdp', (event) => {
      for (const listener of [...this.#cdpListeners]) listener(event);
    });
    engine.on('engine.detached', ({ tabId }) => {
      for (const listener of [...this.#detachListeners]) listener(tabId);
    });
    engine.on('engine.download', (event) => options.emit('download', event));
    engine.on('engine.screenFrame', (picture) => options.screenFrame?.(picture));
    engine.on('engine.screenActed', (acted) => options.screenActed?.(acted));
    engine.onStatus((status) => {
      if (status !== 'connected') return;
      const sync = this.#sync();
      this.#ready = sync;
      void sync.finally(firstDone);
    });
  }

  /**
   * Resolves once the engine was reached and the kept tabs are back (bounded): the tabs listed
   * then are all of them, never an empty browser that fills a moment later.
   */
  whenSynced(): Promise<void> {
    if (this.#synced) return Promise.resolve();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bound = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, FIRST_SYNC_MS);
    });
    return Promise.race([this.#first, bound]).finally(() => clearTimeout(timer));
  }

  /** The page in front of a profile's browser, if it is open. */
  front(profile: ProfileId): string | null {
    const id = this.#front.get(profile);
    return id !== undefined && this.#tabs.has(id) ? id : null;
  }

  get available(): boolean {
    return this.#o.engine !== null;
  }

  /** Calls the engine in main. */
  async call<M extends keyof EngineMethods & string>(
    method: M,
    params: EngineMethods[M]['params'],
    timeoutMs?: number,
  ): Promise<EngineMethods[M]['result']> {
    const engine = this.#o.engine;
    if (engine === null) {
      throw new RpcError('browser.unavailable', 'The browser runs only inside the app');
    }
    await this.#ready;
    const untyped = engine as unknown as {
      call(
        name: string,
        params: unknown,
        options?: { timeoutMs?: number },
      ): Promise<EngineMethods[M]['result']>;
    };
    return untyped.call(
      `engine.${method}`,
      params,
      timeoutMs === undefined ? undefined : { timeoutMs },
    );
  }

  onCdp(listener: (event: EngineEvents['cdp']) => void): () => void {
    this.#cdpListeners.add(listener);
    return () => this.#cdpListeners.delete(listener);
  }

  /** Tab changes (`null`: closed). */
  onTab(listener: (tab: EngineTab | null, tabId: string) => void): () => void {
    this.#tabListeners.add(listener);
    return () => this.#tabListeners.delete(listener);
  }

  onDetached(listener: (tabId: string) => void): () => void {
    this.#detachListeners.add(listener);
    return () => this.#detachListeners.delete(listener);
  }

  // ---------------------------------------------------------------- tabs

  async list(profile: ProfileId | null): Promise<BrowserTab[]> {
    await this.whenSynced();
    await this.#ready;
    return [...this.#tabs.values()]
      .filter((tab) => profile === null || tab.profile === profile)
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((tab) => this.#view(tab));
  }

  /** Every tab the engine reported, without waiting for a sync. */
  listSync(): EngineTab[] {
    return [...this.#tabs.values()];
  }

  engineTab(tabId: string): EngineTab | null {
    return this.#tabs.get(tabId) ?? null;
  }

  get(tabId: string): BrowserTab | null {
    const tab = this.#tabs.get(tabId);
    return tab === undefined ? null : this.#view(tab);
  }

  require(tabId: string): EngineTab {
    const tab = this.#tabs.get(tabId);
    if (tab === undefined) throw new RpcError('browser.no_tab', `No tab ${tabId}`);
    return tab;
  }

  async open(
    profile: ProfileId,
    url: string | null,
    openedBy: 'person' | 'agent' | 'watch',
    openerId: string | null = null,
  ): Promise<EngineTab> {
    const tab = await this.call('open', { profile, url, openedBy, openerId });
    this.#upsert(tab);
    return tab;
  }

  // -------------------------------------------------- take over, hand back

  held(tabId: string): boolean {
    return this.#holds.get(tabId)?.held ?? false;
  }

  /** Who holds a page: `WINDOW`, or a phone's id; null while its agent has it. */
  holder(tabId: string): string | null {
    const hold = this.#holds.get(tabId);
    return hold?.held === true ? hold.by : null;
  }

  /** `by`: the window takes a page from a phone; a phone asks `Screens.take` first. */
  takeOver(tabId: string, signIn = false, by = WINDOW): BrowserTab {
    const hold = this.#hold(tabId);
    const before = this.holder(tabId);
    hold.held = true;
    hold.by = by;
    if (before !== by) this.#o.holdChanged?.(tabId, by);
    hold.request = null;
    if (signIn) hold.signIn = true;
    return this.#changed(tabId);
  }

  handBack(tabId: string, note: string | null): BrowserTab {
    const hold = this.#hold(tabId);
    const wasHeld = hold.held || hold.request !== null;
    if (hold.held) {
      hold.held = false;
      this.#o.holdChanged?.(tabId, null);
    }
    hold.request = null;
    hold.signIn = false;
    this.#o.asks?.remove(tabId);
    if (wasHeld) this.#settle(hold, { kind: 'handedBack', note });
    const view = this.#changed(tabId);
    this.#settleLapsed(hold, 'handedBack', note);
    return view;
  }

  dismissRequest(tabId: string): BrowserTab {
    const hold = this.#hold(tabId);
    if (hold.request !== null) {
      hold.request = null;
      if (!hold.held) {
        hold.signIn = false;
        this.#o.asks?.remove(tabId);
        this.#settle(hold, { kind: 'dismissed' });
      }
    }
    const view = this.#changed(tabId);
    if (!hold.held) this.#settleLapsed(hold, 'dismissed', null);
    return view;
  }

  /** When a conversation asked for a page before the app was closed, while the ask stands. */
  lapsedPageOf(threadId: string): number | null {
    for (const hold of this.#holds.values()) {
      if (hold.lapsed?.threadId === threadId) return hold.lapsed.at;
    }
    // Asked while the app starts, before the pages are back: what is kept says it.
    if (this.#synced) return null;
    return this.#o.asks?.list().find((ask) => ask.threadId === threadId)?.at ?? null;
  }

  /** The conversation went on by another way: its lapsed asks go, except on a page in the person's hands. */
  passLapsedPages(threadId: string): void {
    for (const [tabId, hold] of this.#holds) {
      if (hold.lapsed?.threadId !== threadId || hold.held) continue;
      hold.lapsed = null;
      hold.request = null;
      hold.signIn = false;
      this.#o.asks?.remove(tabId);
      this.#changed(tabId);
    }
  }

  /**
   * Waits until the person is not holding the tab. Resolves `false` when they
   * still hold it after `ms`.
   */
  async whenFree(tabId: string, ms: number, signal: AbortSignal): Promise<boolean> {
    const hold = this.#holds.get(tabId);
    if (hold === undefined || !hold.held) return true;
    const outcome = await this.#wait(hold, ms, signal);
    return outcome !== 'timeout' && !(this.#holds.get(tabId)?.held ?? false);
  }

  /**
   * An agent asks the person to take over (`signIn`: to sign in there);
   * resolves when they hand back or decline.
   */
  async askPerson(
    tabId: string,
    reason: string,
    signal: AbortSignal,
    signIn = false,
    threadId: string | null = null,
  ): Promise<HandBack> {
    const hold = this.#hold(tabId);
    const at = Date.now();
    hold.request = { reason, at };
    hold.signIn = signIn;
    // Asked anew: the ask that came back after the app was closed is this one now.
    hold.lapsed = null;
    if (threadId !== null) {
      const { profile } = this.require(tabId);
      this.#o.asks?.add({ tabId, profile, threadId, reason, signIn, at });
    }
    this.#changed(tabId);
    try {
      const outcome = await this.#wait(hold, Number.POSITIVE_INFINITY, signal);
      return outcome === 'timeout' ? { kind: 'dismissed' } : outcome;
    } finally {
      // The turn that asked was stopped, or its tool gave up on the call. The app closing ends
      // them too, and then the ask stays kept: it comes back with the page.
      if (signal.aborted && !this.#stopped) {
        this.#o.asks?.remove(tabId);
        if (hold.request?.reason === reason) {
          hold.request = null;
          hold.signIn = false;
          this.#changed(tabId);
        }
      }
    }
  }

  // ------------------------------------------------------ agent indicator

  /** An agent acts on a tab: lights the indicator and lets the tab run at full speed. */
  agentActing(tabId: string, agent: Omit<TabAgent, 'action'>, action: string | null): void {
    const previous = this.#agents.get(tabId);
    this.#agents.set(tabId, { ...agent, action });
    const tab = this.#tabs.get(tabId);
    const moved = tab !== undefined && this.#toFront(tab);
    clearTimeout(this.#agentTimers.get(tabId));
    this.#agentTimers.delete(tabId);
    if (
      moved ||
      previous === undefined ||
      previous.action !== action ||
      previous.label !== agent.label
    ) {
      this.#changed(tabId);
    }
    clearTimeout(this.#driveTimers.get(tabId));
    this.#driveTimers.delete(tabId);
    if (!this.#driving.has(tabId)) {
      this.#driving.add(tabId);
      void this.call('drive', { tabId, active: true }).catch(() => undefined);
    }
  }

  /** The agent's call ended: the indicator fades after a moment. */
  agentDone(tabId: string): void {
    const agent = this.#agents.get(tabId);
    if (agent !== undefined && agent.action !== null) {
      this.#agents.set(tabId, { ...agent, action: null });
      this.#changed(tabId);
    }
    clearTimeout(this.#agentTimers.get(tabId));
    this.#agentTimers.set(
      tabId,
      setTimeout(() => {
        this.#agentTimers.delete(tabId);
        if (this.#agents.delete(tabId)) this.#changed(tabId);
      }, AGENT_LINGER_MS),
    );
    clearTimeout(this.#driveTimers.get(tabId));
    this.#driveTimers.set(
      tabId,
      setTimeout(() => {
        this.#driveTimers.delete(tabId);
        this.#driving.delete(tabId);
        if (this.#tabs.has(tabId)) {
          void this.call('drive', { tabId, active: false }).catch(() => undefined);
        }
      }, DRIVE_LINGER_MS),
    );
  }

  /** Pushes a profile's site rules to main, which enforces them on navigation. */
  async pushRules(profile: ProfileId): Promise<void> {
    const rules = this.#o.sites.list(profile);
    await this.call('rules', {
      profile,
      // Main compares origins exactly: a rule reaches the site with and without `www.`.
      allowOrigins: rules.filter((r) => r.rule === 'allow').flatMap((r) => twinOrigins(r.origin)),
      denyOrigins: rules.filter((r) => r.rule === 'deny').flatMap((r) => twinOrigins(r.origin)),
    });
  }

  stop(): void {
    this.#stopped = true;
    for (const timer of this.#agentTimers.values()) clearTimeout(timer);
    for (const timer of this.#driveTimers.values()) clearTimeout(timer);
    for (const hold of this.#holds.values()) this.#settle(hold, { kind: 'closed' });
  }

  // ------------------------------------------------------------ internals

  async #sync(): Promise<void> {
    const engine = this.#o.engine;
    if (engine === null) return;
    try {
      const tabs = await engine.call('engine.tabs');
      const seen = new Set<string>();
      for (const tab of tabs) {
        seen.add(tab.id);
        this.#upsert(tab);
      }
      for (const [tabId, tab] of [...this.#tabs]) {
        if (!seen.has(tabId)) this.#closed(tabId, tab.profile);
      }
      await this.#restore(engine, seen);
      this.#restoreAsks();
      for (const profile of this.#o.sites.profiles()) {
        const rules = this.#o.sites.list(profile);
        await engine.call('engine.rules', {
          profile,
          allowOrigins: rules
            .filter((r) => r.rule === 'allow')
            .flatMap((r) => twinOrigins(r.origin)),
          denyOrigins: rules.filter((r) => r.rule === 'deny').flatMap((r) => twinOrigins(r.origin)),
        });
      }
    } catch (error) {
      this.#o.log.warn('could not sync tabs with the engine', { error });
    }
  }

  /**
   * Once per host, at the first sync: the agents' tabs kept from before a quit come back,
   * asleep, in their order, the page in front of each browser where it was. Nothing loads.
   */
  async #restore(engine: EngineClient, open: ReadonlySet<string>): Promise<void> {
    const kept = this.#o.kept;
    if (kept === undefined || this.#restored) return;
    try {
      const tabs = kept.toRestore(open);
      const back = tabs.length === 0 ? [] : await engine.call('engine.restore', { tabs });
      const fronts = new Set(tabs.filter((tab) => tab.front).map((tab) => tab.id));
      for (const tab of back) {
        if (fronts.has(tab.id)) this.#front.set(tab.profile, tab.id);
        this.#upsert(tab, false);
      }
      this.#restored = true;
      kept.started();
    } catch (error) {
      // Tried again at the next sync; nothing kept is written over meanwhile.
      this.#o.log.warn('could not bring back the kept tabs', { error });
    }
  }

  /** The page an agent used now is its browser's page in front. Returns whether it moved. */
  #toFront(tab: EngineTab): boolean {
    if (!tab.profile.startsWith('agent:') || tab.openedBy === 'watch') return false;
    const before = this.#front.get(tab.profile);
    if (before === tab.id) return false;
    this.#front.set(tab.profile, tab.id);
    // The page that was in front is no longer.
    if (before !== undefined && this.#tabs.has(before)) this.#changed(before);
    return true;
  }

  /** `fresh`: the engine just opened it (not one of the kept tabs brought back). */
  #upsert(tab: EngineTab, fresh = true): void {
    const isNew = !this.#tabs.has(tab.id);
    this.#tabs.set(tab.id, tab);
    if (
      fresh &&
      isNew &&
      (tab.openedBy === 'agent' || (tab.openerId !== null && this.#driving.has(tab.openerId)))
    ) {
      // A page its agent opened, or one it made open, is the page in front now.
      this.#toFront(tab);
      // Main drives these from their first load; hand them back after the linger.
      this.#driving.add(tab.id);
      clearTimeout(this.#driveTimers.get(tab.id));
      this.#driveTimers.set(
        tab.id,
        setTimeout(() => {
          this.#driveTimers.delete(tab.id);
          if (this.#agents.has(tab.id)) return;
          this.#driving.delete(tab.id);
          if (this.#tabs.has(tab.id)) {
            void this.call('drive', { tabId: tab.id, active: false }).catch(() => undefined);
          }
        }, DRIVE_LINGER_MS),
      );
    }
    for (const listener of [...this.#tabListeners]) listener(tab, tab.id);
    this.#o.emit('tabChanged', this.#view(tab));
  }

  #closed(tabId: string, profile: ProfileId): void {
    if (!this.#tabs.delete(tabId)) return;
    const hold = this.#holds.get(tabId);
    this.#holds.delete(tabId);
    if (!this.#stopped) this.#o.asks?.remove(tabId);
    if (hold !== undefined) {
      this.#settle(hold, { kind: 'closed' });
      this.#settleLapsed(hold, 'closed', null);
    }
    this.#agents.delete(tabId);
    if (this.#front.get(profile) === tabId) this.#front.delete(profile);
    clearTimeout(this.#agentTimers.get(tabId));
    clearTimeout(this.#driveTimers.get(tabId));
    this.#agentTimers.delete(tabId);
    this.#driveTimers.delete(tabId);
    this.#driving.delete(tabId);
    for (const listener of [...this.#tabListeners]) listener(null, tabId);
    this.#o.emit('tabClosed', { tabId, profile });
  }

  #hold(tabId: string): Hold {
    this.require(tabId);
    let hold = this.#holds.get(tabId);
    if (hold === undefined) {
      hold = {
        held: false,
        by: WINDOW,
        request: null,
        lapsed: null,
        signIn: false,
        waiters: new Set(),
      };
      this.#holds.set(tabId, hold);
    }
    return hold;
  }

  /**
   * The asks a previous run left, back on their pages. One on a page that did not come back goes:
   * there is nothing to take over. Nothing runs by it: the agent hears of it only when the person
   * hands the page back.
   */
  #restoreAsks(): void {
    for (const ask of this.#o.asks?.list() ?? []) {
      const tab = this.#tabs.get(ask.tabId);
      if (tab === undefined || tab.profile !== ask.profile) {
        this.#o.asks?.remove(ask.tabId);
        const { tabId, profile, threadId, reason } = ask;
        const outcome = 'closed';
        this.#o.lapsedSettled?.({ tabId, profile, threadId, reason, outcome, note: null });
        continue;
      }
      const hold = this.#hold(ask.tabId);
      if (hold.request !== null || hold.held || hold.waiters.size > 0) continue;
      hold.request = { reason: ask.reason, at: ask.at, lapsed: true };
      hold.signIn = ask.signIn;
      hold.lapsed = ask;
      this.#changed(ask.tabId);
    }
  }

  /** The person settled an ask no call waits for: whoever goes on with it hears how. */
  #settleLapsed(hold: Hold, outcome: LapsedPage['outcome'], note: string | null): void {
    const ask = hold.lapsed;
    if (ask === null || this.#stopped) return;
    hold.lapsed = null;
    const { tabId, profile, threadId, reason } = ask;
    this.#o.lapsedSettled?.({ tabId, profile, threadId, reason, outcome, note });
  }

  #settle(hold: Hold, outcome: HandBack): void {
    for (const waiter of [...hold.waiters]) waiter(outcome);
    hold.waiters.clear();
  }

  #wait(hold: Hold, ms: number, signal: AbortSignal): Promise<HandBack | 'timeout'> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason ?? new ToolError('Cancelled'));
        return;
      }
      const done = (outcome: HandBack | 'timeout') => {
        hold.waiters.delete(waiter);
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        resolve(outcome);
      };
      const waiter = (outcome: HandBack) => done(outcome);
      const onAbort = () => {
        hold.waiters.delete(waiter);
        clearTimeout(timer);
        reject(signal.reason ?? new ToolError('Cancelled'));
      };
      const timer = Number.isFinite(ms) ? setTimeout(() => done('timeout'), ms) : undefined;
      hold.waiters.add(waiter);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  #changed(tabId: string): BrowserTab {
    const tab = this.require(tabId);
    const view = this.#view(tab);
    this.#o.emit('tabChanged', view);
    return view;
  }

  #view(tab: EngineTab): BrowserTab {
    const hold = this.#holds.get(tab.id);
    return {
      ...tab,
      held: hold?.held ?? false,
      ...(hold?.held === true && hold.by !== WINDOW ? { onPhone: true as const } : {}),
      request: hold?.request ?? null,
      ...(hold?.signIn === true ? { signIn: true } : {}),
      agent: this.#agents.get(tab.id) ?? null,
      ...(this.#front.get(tab.profile) === tab.id ? { front: true } : {}),
    };
  }
}
