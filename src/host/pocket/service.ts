import { hostname } from 'node:os';
import { join } from 'node:path';
import type { WebSocket } from 'ws';
import type { Logger } from '../../node/log';
import { mediaKindOf, nameOf, thumbWidth } from '../../shared/media';
import type { NotifyService } from '../../shared/notify';
import {
  DOOR,
  PAIR_KEY,
  POCKET_LIMITS,
  type PocketAsk,
  type PocketDomain,
  type PocketInvite,
  type PocketLook,
  type PocketMe,
  type PocketNotice,
  type PocketPhoneKind,
  type PocketRoad,
  type PocketState,
  type PocketStep,
  type PocketSubscription,
  TARGET_KEY,
} from '../../shared/pocket';
import { RpcError } from '../../shared/rpc/errors';
import type { PeerInfo } from '../../shared/rpc/spec';
import type { Thread } from '../../shared/sessions';
import type { SettingKey } from '../../shared/settings';
import type { ScreensService } from '../browser/service';
import type { BusyTracker } from '../kernel/busy';
import type { KernelDoor } from '../kernel/domain';
import { checkAccess } from '../sessions/media/access';
import { mediaRoot } from '../sessions/media/store';
import type { SettingsStore } from '../settings/store';
import {
  type Behind,
  Door,
  type KeyOwner,
  type Pairing,
  type ServedFile,
  type SmallPicture,
  type Waited,
} from './door';
import { gateOf, keeps } from './gate';
import { hashOf, newCode, newId, newKey, newNumber, sameHash } from './keys';
import { CLOSED, PhoneLine } from './line';
import { type Listener, Notices } from './notices';
import { Pages } from './pages';
import { newSigner, Pusher, type Signer, subscriptionOf } from './push';
import type { Road } from './road';
import { PhoneScreens, type ScreenSide } from './screens';
import type { PocketStore } from './store';
import { type FileName, type PhoneSide, Visit } from './visit';
import { wordsOf } from './words';

type Events = PocketDomain['events'];

/** The settings a phone's page is drawn by, and nothing else of them. */
const LOOK: Readonly<Record<keyof PocketLook, SettingKey>> = {
  language: 'general.language',
  accent: 'appearance.accent',
  accentColor: 'appearance.accentColor',
  contrast: 'appearance.contrast',
  diffPalette: 'appearance.diffPalette',
  showReasoning: 'sessions.showReasoning',
  mergeMethod: 'hosting.mergeMethod',
  deleteBranchOnMerge: 'hosting.deleteBranchOnMerge',
  defaultBranch: 'ship.defaultBranch',
};

/** A phone that was let in comes for its key within this. */
const KEY_MS = 60_000;
/** Tailscale is away for now; what was made there still stands. */
const AWAY: ReadonlySet<PocketStep> = new Set(['closed', 'otherUser', 'signIn', 'start', 'failed']);
/** How often one code may be opened while its question waits. */
const OPENED = 5;
/** Codes of one box that work at once. */
const CODES = 3;
/** Sockets of one phone at once: its page, its icon, and one on its way out. */
const LINES = 3;
/** A code in an icon that was not opened yet. */
const HOME_MS = 7 * 24 * 60 * 60_000;
/** Codes of one phone that work: each load of the page makes one, and any may be the icon's. */
const HOMES = 6;
/** When a phone was here is written down this often at most. */
const SEEN_MS = 60_000;
const FILES = 600;
/** A page asks for a file and names it at once: whichever comes first waits for the other. */
const NAMED_MS = 8000;
/** The road is looked at again this often while the person is on a page of Tailscale's. */
const FOLLOW_MS = 3000;
const FOLLOW_LIMIT_MS = 15 * 60_000;

/** Taking the address back at a quit: main ends the host after eight seconds. */
const QUIT_MS = 4000;
/** While Tailscale is away it is looked at again after this, then after twice as long each time. */
const TEND_MS = 5000;
const TEND_MAX_MS = 2 * 60_000;
/** A request that says it came from the internet has the road read, this often at most. */
const EXPOSED_MS = 30_000;

/** The first visit to a new address makes its certificate; the person waits for part of it. */
const VISIT_MS = 60_000;
const VISIT_PAUSE_MS = 2000;
const VISIT_WAIT_MS = 20_000;

/** Seals what must not be read from the database (`git/os-bridge.ts`). */
export interface Sealer {
  seal(text: string): Promise<string>;
  open(sealed: string): Promise<string>;
}

export interface PocketOptions {
  readonly store: PocketStore;
  readonly dataDir: string;
  /** Where the page's own files are. */
  readonly pagesDir: string;
  readonly log: Logger;
  readonly settings: SettingsStore;
  readonly kernel: KernelDoor;
  readonly notify: NotifyService;
  readonly busy: Pick<BusyTracker, 'count' | 'onChange'>;
  readonly road: Road;
  readonly sealer: Sealer;
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  /** The agents' pages; undefined where the host has no browser. */
  readonly browser?: () => ScreensService | undefined;
  /** A small picture of a file, by the system; null when it cannot. */
  readonly small: (path: string, width: number) => Promise<SmallPicture | null>;
  /** Only in development and tests: the address is this one, and there is no road. */
  readonly address?: string;
  readonly now?: () => number;
  readonly fetch?: typeof fetch;
  readonly wrongMs?: number;
}

interface Invite {
  readonly hash: string;
  readonly until: number;
}

interface Asking {
  readonly ask: PocketAsk;
  /** The code it came with, and how many times it was opened by now. */
  readonly codeHash: string;
  readonly opened: number;
  readonly ticketHash: string;
  /** The code's own end: the question goes with it. */
  readonly until: number;
  answer: 'waiting' | 'yes' | 'no';
  phoneId: string | null;
  /** The key the last answer carried: another is given while nothing used it. */
  keyHash: string | null;
  readonly heard: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | undefined;
}

interface Line {
  readonly line: PhoneLine;
  readonly owner: KeyOwner;
  readonly visit: Visit;
}

/**
 * Another device of the private network. A phone has two addresses there, one of each kind, and
 * may come by either: only two of the same kind tell two devices apart.
 */
function elsewhere(a: string, b: string): boolean {
  return a !== b && a.includes(':') === b.includes(':');
}

export class PocketService implements Behind {
  readonly #o: PocketOptions;
  readonly #now: () => number;
  /** Another one each time the app starts: what pages told the one before is forgotten. */
  readonly #run = newId();
  readonly #lines = new Set<Line>();
  readonly #screens: PhoneScreens;
  readonly #files = new Map<string, FileName>();
  readonly #fileWaits = new Map<string, Set<() => void>>();
  readonly #operations = new Map<string, Set<string>>();
  readonly #seen = new Map<string, number>();
  readonly #notices: Notices;
  readonly #offs: (() => void)[] = [];
  #door: Door | null = null;
  #road: PocketRoad | null = null;
  /** The codes that still let a phone ask, the latest last. */
  #invites: Invite[] = [];
  /** The phone that waits for the person's answer. */
  #asking: Asking | null = null;
  /** Those that have it, until their key is seen in use. */
  readonly #answered = new Set<Asking>();
  #follow: ReturnType<typeof setTimeout> | undefined;
  #tending: ReturnType<typeof setTimeout> | undefined;
  #exposedAt = Number.NEGATIVE_INFINITY;
  #pusher: Promise<Pusher> | null = null;
  #signer: Promise<Signer> | null = null;
  #turn: Promise<unknown> = Promise.resolve();
  #nextLine = 1;
  #awake = false;
  #visited: string | null = null;
  #stopped = false;

  constructor(options: PocketOptions) {
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#screens = new PhoneScreens({
      log: options.log,
      browser: options.browser ?? (() => undefined),
      onHolding: () => this.#tellAwake(),
      finishSignIn: (tabId, signedIn) =>
        options.kernel.call(
          'agents.finishSiteSignIn',
          { tabId, signedIn },
          { id: 'pocket', kind: 'host' },
        ),
    });
    this.#notices = new Notices({
      listeners: () => this.#listeners(),
      looksAt: (phoneId) => this.#looksAt(phoneId),
      attendedAt: () => options.notify.attendedAt?.() ?? null,
      waits: (target) => options.notify.waits?.(target) ?? false,
      words: (request) =>
        wordsOf(
          request,
          (method, params) => this.#call(method, params),
          options.settings.get('general.language'),
        ),
      write: (to, notice) => this.#written(to, notice),
      send: async (to, message) => {
        const subscription = await this.#subscription(to.keyHash);
        if (subscription === null) return 'failed';
        return (await this.#push()).send(subscription, message);
      },
      gone: (to) => {
        options.store.removePush(to.keyHash);
        this.#changed();
      },
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  /** Hears what a phone is told of. */
  listen(): void {
    const { settings, notify, busy } = this.#o;
    this.#offs.push(
      busy.onChange(() => this.#tellAwake()),
      settings.subscribe((change) => {
        if (Object.values(LOOK).includes(change.key)) this.#o.emit('lookChanged', this.look());
      }),
    );
    const off = notify.onRaised?.((request) => this.#notices.raise(request));
    if (off !== undefined) this.#offs.push(off);
  }

  /** What was on is on again, once the window shows. */
  start(): void {
    const { store } = this.#o;
    store.forgetIdle(this.#now() - POCKET_LIMITS.idleMs);
    if (store.kept('on') === '1') void this.#one(() => this.#open()).catch(() => undefined);
    // Turned off while Tailscale was closed, or left by a crash: what was made there goes now.
    else this.#tend(0);
  }

  /**
   * Looks by itself while something is left to do that waits on Tailscale: it was away as the app
   * began, or what was made there could not be taken back yet. Less and less often, and not at all
   * once it is done.
   */
  #tend(turn: number): void {
    clearTimeout(this.#tending);
    this.#tending = undefined;
    if (this.#stopped || this.#o.address !== undefined) return;
    const { store } = this.#o;
    const on = (): boolean => store.kept('on') === '1';
    const left = on()
      ? this.#road !== null && AWAY.has(this.#road.step)
      : store.kept('served') !== null;
    if (!left) return;
    const pause = on() || turn > 0 ? Math.min(TEND_MS * 2 ** turn, TEND_MAX_MS) : 0;
    this.#tending = setTimeout(() => {
      const work = this.#one(() => (on() ? this.#open() : this.#o.road.off()));
      void work.catch(() => undefined).then(() => this.#tend(turn + 1));
    }, pause);
    this.#tending.unref();
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    for (const off of this.#offs.splice(0)) off();
    clearTimeout(this.#follow);
    if (this.#asking !== null) this.#end(this.#asking);
    for (const asking of [...this.#answered]) clearTimeout(asking.timer);
    this.#notices.stop();
    clearTimeout(this.#tending);
    this.#endLines(CLOSED.off);
    // While the door still holds its port, answering nobody: were it let go first, whoever took it
    // would be served to the phone, over the same address, until the app is back.
    if (this.#o.address === undefined) {
      const limit = new Promise((done) => setTimeout(done, QUIT_MS).unref());
      await Promise.race([this.#o.road.end().catch(() => undefined), limit]);
    }
    await this.#close();
  }

  // ------------------------------------------------------------- the window's

  state(): PocketState {
    const { store } = this.#o;
    const pushes = store.pushes();
    return {
      on: store.kept('on') === '1',
      road: this.#road,
      phones: store.phones().map((phone) => ({
        ...phone,
        here: this.#here(phone.id),
        notified: pushes.some((push) => push.phoneId === phone.id),
      })),
      asking: this.#asking?.ask ?? null,
      toldPublicName: store.kept('told') === '1',
    };
  }

  turnOn(): Promise<PocketState> {
    return this.#one(async () => {
      this.#o.store.keep('on', '1');
      await this.#open();
      return this.state();
    });
  }

  turnOff(): Promise<PocketState> {
    return this.#one(async () => {
      this.#o.store.keep('on', null);
      clearTimeout(this.#follow);
      this.#forgetInvite();
      this.#endLines(CLOSED.off);
      this.#road = null;
      this.#changed();
      // The address first, while the door still holds its port and answers nobody.
      if (this.#o.address === undefined) {
        await this.#o.road.off().catch((error) => {
          this.#o.log.warn('the phone’s address was not taken back', { error: String(error) });
        });
      }
      await this.#close();
      this.#tend(1);
      return this.state();
    });
  }

  refresh(): Promise<PocketState> {
    return this.#one(async () => {
      if (this.#o.store.kept('on') === '1') await this.#open();
      return this.state();
    });
  }

  async openStep(): Promise<void> {
    const step = this.#road?.step;
    if (step === undefined || this.#o.address !== undefined) return;
    await this.#o.road.open(step);
    this.#followRoad(this.#now() + FOLLOW_LIMIT_MS);
  }

  tellPublicName(): PocketState {
    this.#o.store.keep('told', '1');
    this.#changed();
    return this.state();
  }

  /**
   * A new code. One drawn before it in the same box is good until its own end: it may be in a
   * camera already. They all end with the box (`endInvite`).
   */
  invite(): PocketInvite {
    const address = this.#road?.step === 'ready' ? this.#road.address : null;
    if (address === null || this.#door === null) {
      throw new RpcError('pocket.not_ready', 'The way to the phone is not ready');
    }
    this.#room();
    const code = newCode();
    const until = this.#now() + POCKET_LIMITS.inviteMs;
    this.#invites = [
      ...this.#invites.filter((one) => one.until > this.#now()),
      { hash: hashOf(code), until },
    ].slice(-CODES);
    return { url: `${address}/#${PAIR_KEY}=${code}`, expiresAt: until };
  }

  endInvite(): void {
    this.#forgetInvite();
  }

  answer(id: string, letIn: boolean): PocketState {
    const asking = this.#asking;
    if (asking === null || asking.ask.id !== id || this.#now() > asking.until) {
      throw new RpcError('pocket.not_found', 'That phone no longer waits');
    }
    if (letIn) {
      this.#room();
      const now = this.#now();
      const { name, kind } = asking.ask;
      asking.phoneId = newId();
      this.#o.store.addPhone({
        id: asking.phoneId,
        name: this.#freeName(name),
        kind,
        pairedAt: now,
        seenAt: now,
      });
      this.#o.log.info('a phone was let in', { phone: asking.phoneId, kind });
    }
    asking.answer = letIn ? 'yes' : 'no';
    this.#asking = null;
    this.#answered.add(asking);
    clearTimeout(asking.timer);
    // The phone comes for its key within this, or it lost its way: then it is not paired.
    asking.timer = setTimeout(() => this.#end(asking), KEY_MS);
    asking.timer.unref();
    for (const tell of [...asking.heard]) tell();
    this.#changed();
    return this.state();
  }

  remove(phoneId: string): PocketState {
    if (this.#o.store.phone(phoneId) !== null) this.#remove(phoneId);
    return this.state();
  }

  /** Someone may be waiting on their phone for what works now. */
  awake(): boolean {
    const { store, busy } = this.#o;
    // And a phone that has an agent's page works on it itself.
    const works = busy.count > 0 || this.#screens.holding;
    return works && store.kept('on') === '1' && store.phones().length > 0;
  }

  // -------------------------------------------------------- behind the door

  owner(secret: string): KeyOwner | null {
    const { store } = this.#o;
    const keyHash = hashOf(secret);
    const key = store.key(keyHash);
    const now = this.#now();
    if (key === null) return null;
    if (now - (key.usedAt ?? key.madeAt) > POCKET_LIMITS.idleMs) {
      store.removeKey(keyHash);
      return null;
    }
    if (store.phone(key.phoneId) === null) return null;
    if (key.usedAt === null || now - key.usedAt > SEEN_MS) {
      store.keyUsed(keyHash, now);
      this.#isSeen(key.phoneId);
    }
    return { phoneId: key.phoneId, keyHash };
  }

  stillIn({ keyHash, phoneId }: KeyOwner): boolean {
    const { store } = this.#o;
    return store.key(keyHash)?.phoneId === phoneId && store.phone(phoneId) !== null;
  }

  me(owner: KeyOwner): PocketMe {
    return {
      phone: this.#o.store.phone(owner.phoneId)?.name ?? '',
      computer: hostname(),
      language: this.#o.settings.get('general.language'),
    };
  }

  pair(code: string, name: string, kind: PocketPhoneKind): Pairing | null {
    const now = this.#now();
    const hash = hashOf(code);
    const ticket = newKey();
    const waits = this.#asking;
    let invite = this.#invites.find((one) => sameHash(hash, one.hash));
    let opened = 1;
    if (waits !== null) {
      // The code of the phone that waits, opened again: by the same one (a page read twice), or by
      // someone who saw the QR. Nothing tells them apart for sure, so it is a new question with a
      // new number: an Allow on its way finds the old one gone, and who had it hears no.
      if (!sameHash(hash, waits.codeHash) || now > waits.until || waits.opened >= OPENED)
        return null;
      invite = { hash, until: waits.until };
      opened = waits.opened + 1;
      this.#end(waits);
    }
    if (invite === undefined || now > invite.until) return null;
    this.#invites = [];
    const ask: PocketAsk = { id: newId(), name, kind, number: newNumber() };
    const asking: Asking = {
      ask,
      codeHash: hash,
      opened,
      ticketHash: hashOf(ticket),
      until: invite.until,
      answer: 'waiting',
      phoneId: null,
      keyHash: null,
      heard: new Set(),
      timer: setTimeout(() => this.#end(asking), invite.until - this.#now()),
    };
    asking.timer?.unref();
    this.#asking = asking;
    this.#changed();
    return { ticket, number: ask.number };
  }

  async wait(ticket: string, signal: AbortSignal): Promise<Waited | null> {
    const hash = hashOf(ticket);
    const asking = [this.#asking, ...this.#answered].find(
      (one) => one !== null && sameHash(hash, one.ticketHash),
    );
    if (asking == null) return null;
    if (asking.answer === 'waiting') {
      await new Promise<void>((resolve) => {
        const done = (): void => {
          asking.heard.delete(done);
          signal.removeEventListener('abort', done);
          resolve();
        };
        asking.heard.add(done);
        signal.addEventListener('abort', done);
      });
    }
    if (this.#asking === asking) return { state: 'asking' };
    if (!this.#answered.has(asking)) return null;
    if (asking.answer !== 'yes' || asking.phoneId === null) {
      this.#end(asking);
      return null;
    }
    const { store } = this.#o;
    // An answer that was lost on its way: the key it carried is thrown away for a new one.
    if (asking.keyHash !== null && store.key(asking.keyHash)?.usedAt == null) {
      store.removeKey(asking.keyHash);
    } else if (asking.keyHash !== null) return null;
    const key = newKey();
    asking.keyHash = hashOf(key);
    store.addKey(asking.keyHash, asking.phoneId, this.#now());
    return { state: 'in', key };
  }

  home(code: string, from: string): string | null {
    const { store } = this.#o;
    const hash = hashOf(code);
    const home = store.home(hash);
    if (home === null || this.#now() - home.madeAt > HOME_MS) return null;
    if (store.phone(home.phoneId) === null) return null;
    if (elsewhere(home.madeFor, from)) return null;
    // Used once: the key it gave was seen since. Until then its answer may have been lost.
    if (home.keyHash !== null) {
      const given = store.key(home.keyHash);
      if (given === null || given.usedAt !== null) return null;
      store.removeKey(home.keyHash);
    }
    const key = newKey();
    store.addKey(hashOf(key), home.phoneId, this.#now());
    store.homeUsed(hash, hashOf(key));
    return key;
  }

  homeCode(owner: KeyOwner, from: string): string | null {
    // Android's icon has the browser's own cookies, and would be made anew with each address.
    if (this.#o.store.phone(owner.phoneId)?.kind === 'android') return null;
    const code = newCode();
    this.#o.store.addHome(
      { hash: hashOf(code), phoneId: owner.phoneId, madeAt: this.#now(), madeFor: from },
      HOMES,
    );
    return code;
  }

  leave(owner: KeyOwner): void {
    this.#remove(owner.phoneId);
  }

  async keepPicture(bytes: Buffer, name: string): Promise<{ path: string; name: string }> {
    // Its type is read from what it holds, by the same rule as a picture pasted in the window.
    return (await this.#o.kernel.call(
      'code.storeImage',
      { name: name === '' ? 'picture' : name, data: bytes.toString('base64') },
      { id: 'pocket', kind: 'host' },
    )) as { path: string; name: string };
  }

  async file(owner: KeyOwner, id: string): Promise<ServedFile | null> {
    const key = `${owner.phoneId} ${id}`;
    if (!this.#files.has(key)) await this.#named(key);
    const named = this.#files.get(key);
    if (named === undefined) return null;
    const thread = (await this.#call('sessions.thread', { id: named.threadId })) as Thread | null;
    // Only what a conversation shows: a picture, a clip, a sound, a document. Never a file by its
    // name alone, and never one outside the thread's folder, whoever wrote its path in a message.
    if (thread === null || mediaKindOf(named.path) === null) return null;
    const found = checkAccess(
      {
        cwd: thread.cwd,
        folders: [join(mediaRoot(this.#o.dataDir), thread.id), this.#picturesDir],
        names: () => false,
      },
      named.path,
      false,
    );
    if (found === null) return null;
    const drawn = found.kind !== 'file';
    const served = {
      path: found.path,
      mime: found.mime,
      bytes: found.bytes,
      ...(drawn ? {} : { keep: nameOf(found.path) }),
    };
    if (named.width === null || !drawn || found.kind === 'audio') return served;
    if (found.kind === 'image' && (found.width ?? Number.POSITIVE_INFINITY) <= named.width) {
      return served;
    }
    const small = await this.#o.small(found.path, thumbWidth(named.width)).catch(() => null);
    if (small === null) return found.kind === 'image' ? served : null;
    return { ...served, mime: small.mime, small: small.bytes };
  }

  connect(owner: KeyOwner, socket: WebSocket): void {
    const log = this.#o.log.child('line');
    const peer: PeerInfo = { id: `phone:${owner.phoneId}:${this.#nextLine++}`, kind: 'phone' };
    const line = new PhoneLine(socket, {
      keeps,
      now: this.#now,
      onSeen: (frame) => screen.seen(frame),
      onShown: (shown) => screen.shown(shown),
      onNonsense: (reason) => log.warn('a phone was closed', { phone: owner.phoneId, reason }),
    });
    const screen = this.#screens.open(owner.phoneId, line);
    const visit = new Visit({
      run: (method, params) => this.#o.kernel.call(method, params, peer),
      phone: this.#side(owner, screen),
      picturesDir: this.#picturesDir,
      now: this.#now,
    });
    const own: Line = { line, owner, visit };
    line.onClose(() => {
      this.#lines.delete(own);
      visit.end();
      this.#screens.closed(screen);
      this.#isSeen(owner.phoneId);
      if (!this.#stopped) this.#changed();
    });
    this.#lines.add(own);
    const mine = [...this.#lines].filter(({ owner: one }) => one.phoneId === owner.phoneId);
    if (mine.length > LINES) mine[0]?.line.end(1000);
    this.#notices.opened(owner.keyHash);
    this.#isSeen(owner.phoneId);
    line.hello({ me: this.me(owner), run: this.#run });
    this.#o.kernel.accept(
      line,
      peer,
      gateOf(visit, () => {
        log.warn('a phone was closed', { phone: owner.phoneId, reason: 'asks for what is closed' });
        line.end(CLOSED.nonsense);
      }),
    );
    this.#changed();
  }

  exposed(): void {
    // Only a word in a request, which any program of this computer can write: the road itself is
    // read, and what it says counts (`#open` ends the phones when it is so).
    if (this.#o.address !== undefined || this.#now() - this.#exposedAt < EXPOSED_MS) return;
    this.#exposedAt = this.#now();
    this.#o.log.warn('a request said that it came from the internet');
    void this.refresh().catch(() => undefined);
  }

  // -------------------------------------------------------- what is told on

  /** Output of a terminal, as any window hears it: taken for each phone that reads it. */
  output(id: string, seq: number): void {
    for (const { visit } of this.#lines) visit.heard(id, seq);
  }

  /** What waits for the person now, by the keys of `notify`. */
  waiting(keys: ReadonlySet<string>): void {
    this.#notices.settled(keys);
  }

  look(): PocketLook {
    const { settings } = this.#o;
    return Object.fromEntries(
      Object.entries(LOOK).map(([name, key]) => [name, settings.get(key)]),
    ) as unknown as PocketLook;
  }

  // ------------------------------------------------------------------ inside

  get #picturesDir(): string {
    return join(this.#o.dataDir, 'attachments');
  }

  #side(owner: KeyOwner, screen: ScreenSide): PhoneSide {
    const operations = this.#operations.get(owner.phoneId) ?? new Set<string>();
    this.#operations.set(owner.phoneId, operations);
    return {
      operations,
      screen,
      look: () => this.look(),
      nameFile: (file) => {
        const key = `${owner.phoneId} ${file.id}`;
        this.#files.delete(key);
        this.#files.set(key, file);
        while (this.#files.size > FILES) {
          this.#files.delete(this.#files.keys().next().value as string);
        }
        for (const tell of [...(this.#fileWaits.get(key) ?? [])]) tell();
      },
      pushKey: async () => (await this.#signerOf()).public,
      subscribe: async (given: PocketSubscription) => {
        const subscription = subscriptionOf(given);
        if (subscription === null) {
          throw new RpcError('pocket.no_push', 'This browser’s notifications are not supported');
        }
        const sealed = await this.#o.sealer.seal(JSON.stringify(subscription));
        // Removed while it was being sealed: it is not brought back.
        if (this.#o.store.key(owner.keyHash) === null) return;
        this.#o.store.addPush({ ...owner, sealed }, this.#now());
        this.#changed();
      },
      unsubscribe: async () => {
        this.#o.store.removePush(owner.keyHash);
        this.#changed();
      },
    };
  }

  /** Opens the door and has the address lead to it, or says what is missing. */
  async #open(): Promise<void> {
    if (this.#stopped) return;
    const { store, log } = this.#o;
    if (this.#door === null) {
      const pages = new Pages(this.#o.pagesDir);
      const door = new Door({
        behind: this,
        pages,
        log,
        address: () => this.#address(),
        now: this.#now,
        ...(this.#o.wrongMs === undefined ? {} : { wrongMs: this.#o.wrongMs }),
      });
      const kept = Number(store.kept('port') ?? 0);
      let port: number;
      try {
        port = await door.open(Number.isInteger(kept) && kept > 1023 && kept < 65536 ? kept : 0);
      } catch {
        // Something else has it now: another one, kept from here on.
        port = await door.open(0);
      }
      store.keep('port', String(port));
      this.#door = door;
    }
    const before = this.#address();
    if (this.#o.address !== undefined) {
      this.#road = { step: 'ready', detail: null, address: this.#o.address };
    } else {
      this.#road = await this.#o.road.look(Number(store.kept('port')));
      // Known again from the start the next time, before Tailscale itself is up.
      if (this.#road.address !== null) store.keep('address', this.#road.address);
      await this.#visit(this.#road.address);
    }
    if (before !== null && this.#address() !== before) this.#endLines(CLOSED.off);
    this.#changed();
    if (this.#tending === undefined || !AWAY.has(this.#road.step)) this.#tend(0);
  }

  /**
   * Where the door is asked at. What was made in Tailscale stays there while its program is closed
   * or signed out, so a phone is served the moment it is back; not where the address turned out to be open to everyone, or someone else's.
   */
  #address(): string | null {
    if (this.#stopped || this.#o.store.kept('on') !== '1') return null;
    if (this.#o.address !== undefined && this.#road?.step !== 'public') return this.#o.address;
    const step = this.#road?.step ?? 'closed';
    if (step === 'ready') return this.#road?.address ?? null;
    return AWAY.has(step) ? this.#o.store.kept('address') : null;
  }

  /**
   * Goes to its own address once, as the phone will: the first visit is when the network's
   * certificate is made, which takes a while, and what became of it is in the log.
   */
  async #visit(address: string | null): Promise<void> {
    if (address === null || this.#visited === address) return;
    this.#visited = address;
    const from = this.#now();
    const visit = (async (): Promise<{ status: number } | { failed: string }> => {
      for (;;) {
        try {
          const { status } = await (this.#o.fetch ?? fetch)(`${address}${DOOR.me}`, {
            redirect: 'error',
            signal: AbortSignal.timeout(VISIT_MS),
          });
          return { status };
        } catch (error) {
          // While its certificate is made it does not answer: seen to take over ten seconds.
          if (this.#now() - from > VISIT_MS || this.#stopped || this.#address() !== address) {
            this.#visited = null;
            const { cause } = error as { cause?: { code?: unknown } };
            return { failed: String(cause?.code ?? (error as Error).name) };
          }
          await new Promise((done) => setTimeout(done, VISIT_PAUSE_MS).unref());
        }
      }
    })();
    void visit.then((went) =>
      this.#o.log.info('the phone’s address was visited', { ...went, ms: this.#now() - from }),
    );
    await Promise.race([visit, new Promise((done) => setTimeout(done, VISIT_WAIT_MS))]);
  }

  async #close(): Promise<void> {
    const door = this.#door;
    this.#door = null;
    this.#endLines(CLOSED.off);
    await door?.close();
  }

  #endLines(code: number, phoneId?: string): void {
    for (const { line, owner } of [...this.#lines]) {
      if (phoneId === undefined || owner.phoneId === phoneId) line.end(code);
    }
    this.#screens.gone(phoneId);
  }

  #followRoad(until: number): void {
    clearTimeout(this.#follow);
    this.#follow = setTimeout(() => {
      void this.refresh().then((state) => {
        const waits = state.on && state.road !== null && state.road.step !== 'ready';
        if (waits && !this.#stopped && this.#now() < until) this.#followRoad(until);
      });
    }, FOLLOW_MS);
    this.#follow.unref();
  }

  #room(): void {
    if (this.#o.store.phones().length >= POCKET_LIMITS.phones) {
      throw new RpcError('pocket.full', 'Five phones are paired already');
    }
  }

  #freeName(name: string): string {
    const taken = new Set(this.#o.store.phones().map((phone) => phone.name));
    if (!taken.has(name)) return name;
    for (let number = 2; ; number++) {
      if (!taken.has(`${name} ${number}`)) return `${name} ${number}`;
    }
  }

  #forgetInvite(): void {
    this.#invites = [];
    if (this.#asking !== null) this.#end(this.#asking);
  }

  /** A question is over: whoever still waits on it hears no. */
  #end(asking: Asking): void {
    clearTimeout(asking.timer);
    if (this.#asking === asking) this.#asking = null;
    this.#answered.delete(asking);
    const { store } = this.#o;
    // Let in, and it never came for its key, or never used it.
    if (asking.phoneId !== null && store.key(asking.keyHash ?? '')?.usedAt == null) {
      store.removePhone(asking.phoneId);
    }
    for (const tell of [...asking.heard]) tell();
    if (!this.#stopped) this.#changed();
  }

  #remove(phoneId: string): void {
    this.#o.store.removePhone(phoneId);
    this.#endLines(CLOSED.removed, phoneId);
    for (const asking of [...this.#answered]) {
      if (asking.phoneId === phoneId) this.#end(asking);
    }
    this.#operations.delete(phoneId);
    this.#seen.delete(phoneId);
    for (const key of [...this.#files.keys()]) {
      if (key.startsWith(`${phoneId} `)) this.#files.delete(key);
    }
    this.#o.log.info('a phone was removed', { phone: phoneId });
    this.#changed();
  }

  #here(phoneId: string): boolean {
    for (const { owner } of this.#lines) if (owner.phoneId === phoneId) return true;
    return false;
  }

  /** Whether its page is before the person now: asked of the phone, since one that sleeps says nothing. */
  async #looksAt(phoneId: string): Promise<boolean> {
    const mine = [...this.#lines].filter(({ owner }) => owner.phoneId === phoneId);
    return (await Promise.all(mine.map(({ line }) => line.isLookedAt()))).includes(true);
  }

  #isSeen(phoneId: string): void {
    const now = this.#now();
    if (now - (this.#seen.get(phoneId) ?? 0) < SEEN_MS) return;
    this.#seen.set(phoneId, now);
    if (!this.#stopped) this.#o.store.seen(phoneId, now);
  }

  #named(key: string): Promise<void> {
    return new Promise((resolve) => {
      const waits = this.#fileWaits.get(key) ?? new Set<() => void>();
      this.#fileWaits.set(key, waits);
      const done = (): void => {
        clearTimeout(timer);
        waits.delete(done);
        if (waits.size === 0) this.#fileWaits.delete(key);
        resolve();
      };
      const timer = setTimeout(done, NAMED_MS);
      waits.add(done);
    });
  }

  #call(method: string, params: unknown): Promise<unknown> {
    return this.#o.kernel.call(method, params, { id: 'pocket', kind: 'host' });
  }

  #changed(): void {
    this.#o.emit('changed', this.state());
    this.#tellAwake();
  }

  #tellAwake(): void {
    const awake = this.awake();
    if (awake === this.#awake || this.#stopped) return;
    this.#awake = awake;
    this.#o.emit('awakeChanged', awake);
  }

  #one<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#turn.then(work, work);
    this.#turn = next.catch((error) => {
      this.#o.log.error('the phone’s way in', { error });
    });
    return next;
  }

  // ----------------------------------------------------------- notifications

  #listeners(): Listener[] {
    const phones = new Map(this.#o.store.phones().map((phone) => [phone.id, phone]));
    return this.#o.store.pushes().flatMap(({ keyHash, phoneId }) => {
      const phone = phones.get(phoneId);
      return phone === undefined ? [] : [{ keyHash, phoneId, kind: phone.kind }];
    });
  }

  async #subscription(keyHash: string): Promise<PocketSubscription | null> {
    const kept = this.#o.store.pushes().find((push) => push.keyHash === keyHash);
    if (kept === undefined) return null;
    try {
      return subscriptionOf(
        JSON.parse(await this.#o.sealer.open(kept.sealed)) as PocketSubscription,
      );
    } catch {
      // Sealed by another person's store, or damaged: the page subscribes again when it opens.
      this.#o.store.removePush(keyHash);
      return null;
    }
  }

  #push(): Promise<Pusher> {
    this.#pusher ??= this.#signerOf().then(
      (signer) =>
        new Pusher(signer, this.#o.fetch, this.#now, (service, status) =>
          this.#o.log.info('a notification was given to its service', { service, status }),
        ),
    );
    return this.#pusher;
  }

  /** The key every notification is signed with: made once, sealed. */
  #signerOf(): Promise<Signer> {
    this.#signer ??= (async () => {
      const kept = this.#o.store.kept('signer');
      if (kept !== null) {
        try {
          return JSON.parse(await this.#o.sealer.open(kept)) as Signer;
        } catch {
          this.#o.log.warn('the key of the notifications could not be read; a new one is made');
        }
      }
      const signer = newSigner();
      this.#o.store.keep('signer', await this.#o.sealer.seal(JSON.stringify(signer)));
      return signer;
    })();
    this.#signer.catch(() => {
      this.#signer = null;
    });
    return this.#signer;
  }

  /** An iPhone draws it by itself from `notification`, whatever becomes of the page's worker. */
  #written(to: Listener, notice: PocketNotice): string {
    const address = this.#address();
    if (to.kind !== 'iphone' || address === null) return JSON.stringify({ notice });
    const { title, body, tag, target } = notice;
    const navigate = `${address}/${target === null ? '' : `#${TARGET_KEY}=${encodeURIComponent(JSON.stringify(target))}`}`;
    return JSON.stringify({
      web_push: 8030,
      mutable: true,
      notification: { title, body, tag, navigate, silent: false, mutable: true },
      notice,
    });
  }
}
