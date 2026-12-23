import type { Contract } from '../../shared/contract';
import { type NotifyTarget, parseTarget } from '../../shared/notify';
import { DOOR, HOME_KEY, PAIR_KEY, type PocketMe, TARGET_KEY } from '../../shared/pocket';
import type { RpcClient } from '../../shared/rpc/client';
import type { Connection, ConnectionStatus, Push, ScreenFrame } from './index';
import { openPush, type PushHandle } from './push';
import { CLOSED, Known, PocketSocket } from './socket';

/** Kept in the page's own storage. The key itself is a cookie no script can read. */
const PAIRED = 'pocket.paired';
const SEEN = 'pocket.seen';
const COMPUTER = 'pocket.computer';
/** Forgotten while the computer could not be reached: it is told the next time it can be. */
const LEAVING = 'pocket.leaving';
/** When the key was last renewed; it lasts 60 days from then. */
const RENEWED = 'pocket.renewed';
const RENEW_MS = 24 * 60 * 60_000;

const OPEN_LIMIT_MS = 10_000;
/** The pauses between tries while the page is on screen; the last one repeats. */
const PAUSES_MS = [500, 1000, 2000, 4000, 8000, 15_000] as const;
/** A page out of sight this long lets go of the computer until it is looked at again. */
const HIDDEN_MS = 10_000;
/** The computer holds the question open for less than this. */
const WAIT_LIMIT_MS = 40_000;
const FILES_KEPT = 400;

/** Storage may be refused (a private page): the page then only forgets sooner. */
const kept = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string | null): void {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Nothing to do: see above.
    }
  },
};

interface Hello {
  readonly me: PocketMe;
  /** Another one each time the app starts: what a page told it before is forgotten. */
  readonly run: string;
}

function isMe(value: unknown): value is PocketMe {
  const v = value as Partial<PocketMe> | null;
  return typeof v === 'object' && v !== null && typeof v.computer === 'string';
}

interface Asked {
  readonly pair: string | null;
  readonly home: string | null;
  readonly target: NotifyTarget | null;
}

/** Reads what the address carries and takes it out of there, history included, before anything else. */
function takeAsked(): Asked {
  const parts = new URLSearchParams(location.hash.slice(1));
  // An icon's address keeps its question for sure; what stands after `#` is not promised there.
  const home = new URLSearchParams(location.search).get(HOME_KEY);
  if (parts.has(PAIR_KEY) || parts.has(TARGET_KEY) || home !== null) {
    history.replaceState(history.state, '', location.pathname);
  }
  return { pair: parts.get(PAIR_KEY), home, target: targetOf(parts.get(TARGET_KEY)) };
}

function targetOf(text: string | null): NotifyTarget | null {
  try {
    return text === null ? null : (parseTarget(JSON.parse(text)) ?? null);
  } catch {
    return null;
  }
}

/** The phone's model, where the browser tells it (Android); else the computer names it by its kind. */
async function model(): Promise<string> {
  const data = (navigator as { userAgentData?: UserAgentData }).userAgentData;
  try {
    return (await data?.getHighEntropyValues(['model']))?.model ?? '';
  } catch {
    return '';
  }
}
interface UserAgentData {
  getHighEntropyValues(names: readonly string[]): Promise<{ readonly model?: string }>;
}

type Answer = { readonly status: number; readonly body: unknown } | null;

/** One question to the door; null when the computer was not reached. */
async function ask(
  path: string,
  init: { readonly body?: unknown; readonly signal?: AbortSignal; readonly limitMs?: number } = {},
): Promise<Answer> {
  const limit = AbortSignal.timeout(init.limitMs ?? OPEN_LIMIT_MS);
  try {
    const response = await fetch(path, {
      method: init.body === undefined ? 'GET' : 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      redirect: 'error',
      signal: init.signal === undefined ? limit : AbortSignal.any([init.signal, limit]),
      ...(init.body === undefined
        ? {}
        : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) }),
    });
    // The network's own answer when the app behind it does not run.
    if (response.status >= 500) return null;
    const text = await response.text();
    return { status: response.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
  } catch {
    return null;
  }
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

class PocketConnection implements Connection {
  readonly rpc: RpcClient<Contract>;
  readonly #push: PushHandle;
  readonly #listeners = new Set<(status: ConnectionStatus) => void>();
  readonly #known = new Known();
  readonly #files = new Map<string, { readonly id: string; readonly params: FileParams }>();
  readonly #targets = new Set<(target: NotifyTarget) => void>();
  #screen: ((frame: ScreenFrame) => void | Promise<void>) | null = null;
  /** A tap that opened the page, until someone listens. */
  #target: NotifyTarget | null = null;
  #status: ConnectionStatus = 'connecting';
  #number: string | null = null;
  #lastSeen: number | null;
  #computer: string | null;
  #run: string | null = null;
  #socket: PocketSocket | undefined;
  /** The socket is opened with a pass of its own (`DOOR.pass`). */
  #byPass = false;
  #asking = false;
  /** There is a computer to go to: a page that still pairs, or no longer may, does not try. */
  #has = false;
  #tries = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #hidden: ReturnType<typeof setTimeout> | undefined;
  #pairing: AbortController | undefined;

  constructor(rpc: RpcClient<Contract>) {
    this.rpc = rpc;
    const seen = Number(kept.get(SEEN));
    this.#lastSeen = Number.isFinite(seen) && seen > 0 ? seen : null;
    this.#computer = kept.get(COMPUTER);
    this.#push = openPush(rpc, () => this.#tell());
    rpc.onStatus((status) => {
      if (status === 'connected') this.#opened();
    });
    document.addEventListener('visibilitychange', () => this.#seen());
    window.addEventListener('online', () => this.retry());
    window.addEventListener('pageshow', () => this.#seen());
    navigator.serviceWorker?.addEventListener('message', (event: MessageEvent<unknown>) => {
      const target = parseTarget((event.data as { target?: unknown } | null)?.target ?? null);
      if (target) for (const listener of [...this.#targets]) listener(target);
    });
    void this.#start();
  }

  get status(): ConnectionStatus {
    return this.#status;
  }
  get number(): string | null {
    return this.#number;
  }
  get lastSeen(): number | null {
    return this.#lastSeen;
  }
  get computer(): { readonly name: string | null } {
    return { name: this.#computer };
  }
  get push(): Push {
    return this.#push.push;
  }

  onStatus(listener: (status: ConnectionStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  onFrame(listener: (frame: ScreenFrame) => void | Promise<void>): () => void {
    this.#screen = listener;
    return () => {
      if (this.#screen === listener) this.#screen = null;
    };
  }

  onTarget(listener: (target: NotifyTarget) => void): () => void {
    this.#targets.add(listener);
    const target = this.#target;
    this.#target = null;
    if (target !== null) queueMicrotask(() => listener(target));
    return () => this.#targets.delete(listener);
  }

  retry(): void {
    if (this.#socket !== undefined) {
      this.#socket.check();
      return;
    }
    if (!this.#has) return;
    this.#tries = 0;
    this.#open();
  }

  pair(code: string): void {
    void this.#pair(code);
  }

  async forget(): Promise<void> {
    this.#pairing?.abort();
    await this.#push.push.stop().catch(() => undefined);
    kept.set(LEAVING, '1');
    this.#unpaired('pairing');
    await this.#leave();
    kept.set(COMPUTER, null);
    kept.set(SEEN, null);
    this.#computer = null;
    this.#lastSeen = null;
    this.#tell();
  }

  fileUrl(threadId: string, path: string, width: number | null): string {
    const key = JSON.stringify([threadId, path, width]);
    let file = this.#files.get(key);
    if (file === undefined) {
      file = { id: newId(), params: { threadId, path, width } };
      this.#files.set(key, file);
      if (this.#files.size > FILES_KEPT) {
        this.#files.delete(this.#files.keys().next().value as string);
      }
      this.#nameFile(file);
    }
    return DOOR.file + file.id;
  }

  async sendPicture(
    picture: Blob,
    name: string,
  ): Promise<{ readonly path: string; readonly name: string }> {
    const response = await fetch(DOOR.picture, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        'content-type': picture.type === '' ? 'application/octet-stream' : picture.type,
        'x-name': encodeURIComponent(name.slice(0, 120)),
      },
      body: picture,
    });
    const body = (await response.json().catch(() => null)) as {
      path?: unknown;
      name?: unknown;
      message?: unknown;
    } | null;
    if (response.ok && typeof body?.path === 'string' && typeof body.name === 'string') {
      return { path: body.path, name: body.name };
    }
    throw new Error(typeof body?.message === 'string' ? body.message : 'The picture was not sent');
  }

  // ----------------------------------------------------------------- the way

  /** Tells the computer it is forgotten. The key is a cookie only the computer can take away. */
  async #leave(): Promise<boolean> {
    if (kept.get(LEAVING) === null) return true;
    const answer = await ask(DOOR.leave, { body: {} });
    if (answer === null) return false;
    kept.set(LEAVING, null);
    return true;
  }

  async #start(): Promise<void> {
    const asked = takeAsked();
    // Someone who opens a code, or a notification, while the page is there only changes what stands
    // after its `#`: nothing is loaded again.
    window.addEventListener('hashchange', () => {
      const now = takeAsked();
      void this.#asked(now).then((pairs) => {
        if (now.pair !== null && !pairs) this.#open();
      });
    });
    if (!(await this.#asked(asked))) this.#open();
  }

  /** What an address asks for. True: the page now pairs, and goes on by itself. */
  async #asked({ pair, home, target }: Asked): Promise<boolean> {
    if (target !== null) {
      if (this.#targets.size === 0) this.#target = target;
      for (const listener of [...this.#targets]) listener(target);
    }
    if (pair === null) {
      if (kept.get(LEAVING) !== null && !(await this.#leave())) {
        this.#set('pairing');
        return true;
      }
      // The first start of the icon. Used before or too old, the key it already has decides.
      if (home !== null && kept.get(PAIRED) === null) {
        await ask(DOOR.home, { body: { code: home } });
      }
      return false;
    }
    // A phone that is already in reads a new QR: there is nothing to ask.
    if (this.#status === 'open') return false;
    if (!(await this.#leave())) this.#set('away');
    const me = await ask(DOOR.me);
    if (isMe(me?.body)) return false;
    void this.#pair(pair);
    return true;
  }

  #open(): void {
    this.#has = true;
    clearTimeout(this.#timer);
    if (this.#socket !== undefined || this.#asking || document.visibilityState === 'hidden') return;
    if (this.#status !== 'away') this.#set('connecting');
    if (!this.#byPass) {
      this.#connect(null);
      return;
    }
    this.#asking = true;
    void ask(DOOR.pass, { body: {} }).then((answer) => {
      this.#asking = false;
      const pass = (answer?.body as { pass?: unknown } | null)?.pass;
      if (typeof pass === 'string') this.#connect(pass);
      else void this.#lost(0, false);
    });
  }

  #connect(pass: string | null): void {
    if (this.#socket !== undefined || document.visibilityState === 'hidden') return;
    const socket = new PocketSocket(
      `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${DOOR.socket}`,
      this.#known,
      {
        hello: (hello) => this.#hello(hello as Hello),
        heard: () => {
          this.#lastSeen = Date.now();
        },
        frame: async ({ tabId, width, height }, bytes) => {
          const picture = new Blob([bytes], { type: 'image/jpeg' });
          await this.#screen?.({ tabId, width, height, picture });
        },
        closed: (code, opened) => {
          if (this.#socket === socket) void this.#lost(code, opened);
        },
      },
      pass,
    );
    this.#socket = socket;
    this.rpc.attach(socket);
  }

  #hello(hello: Hello): void {
    if (!isMe(hello?.me)) return;
    this.#computer = hello.me.computer;
    kept.set(COMPUTER, hello.me.computer);
    kept.set(PAIRED, '1');
    if (this.#run !== null && this.#run !== hello.run) {
      for (const file of this.#files.values()) this.#nameFile(file);
    }
    this.#run = hello.run;
  }

  #opened(): void {
    this.#tries = 0;
    kept.set(SEEN, String(this.#lastSeen ?? Date.now()));
    this.#set('open');
    this.#push.opened();
    this.#forHomeScreen();
    if (Date.now() - Number(kept.get(RENEWED) ?? 0) > RENEW_MS) {
      void ask(DOOR.me).then((me) => {
        if (isMe(me?.body)) kept.set(RENEWED, String(Date.now()));
      });
    }
  }

  /**
   * Only a paired phone's icon knows its way in, so the page has its manifest from now on and not
   * before: a phone reads it once, when it is put there. Asked for with the key.
   */
  #forHomeScreen(): void {
    if (document.querySelector('link[rel=manifest]') !== null) return;
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.crossOrigin = 'use-credentials';
    link.href = '/manifest.webmanifest';
    document.head.append(link);
  }

  async #lost(code: number, opened: boolean): Promise<void> {
    this.#socket = undefined;
    if (this.#lastSeen !== null) kept.set(SEEN, String(this.#lastSeen));
    if (code === CLOSED.removed) return this.#unpaired('removed');
    if (document.visibilityState === 'hidden') return;
    if (opened && this.#tries === 0) {
      // It was fine a moment ago: once more at once, and nothing is said yet.
      this.#set('connecting');
      this.#again(200);
      return;
    }
    // A socket cannot say why it did not open: the door can.
    const me = await ask(DOOR.me);
    if (this.#socket !== undefined) return;
    // Only its plain "nobody" counts: anything else is a computer that is still starting.
    if (me?.status === 200 && me.body === null) {
      this.#unpaired(kept.get(PAIRED) === null ? 'pairing' : 'removed');
      return;
    }
    if (isMe(me?.body) && !this.#byPass) {
      // Known by its cookie and yet its socket was refused: this browser left the cookie out of it.
      this.#byPass = true;
      this.#again(0);
      return;
    }
    if (me === null || this.#tries > 1) this.#set('away');
    this.#again(PAUSES_MS[Math.min(this.#tries, PAUSES_MS.length - 1)] as number);
  }

  #again(afterMs: number): void {
    clearTimeout(this.#timer);
    this.#tries++;
    this.#timer = setTimeout(() => this.#open(), afterMs);
  }

  #unpaired(status: 'pairing' | 'removed' | 'refused'): void {
    this.#has = false;
    clearTimeout(this.#timer);
    kept.set(PAIRED, null);
    this.#known.clear();
    this.#files.clear();
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
    this.#number = null;
    this.#set(status);
  }

  /** The page came to the screen, or left it. */
  #seen(): void {
    clearTimeout(this.#hidden);
    if (document.visibilityState === 'visible') {
      if (this.#socket !== undefined) {
        this.#socket.shown(true);
        this.#socket.check();
      } else if (this.#has) {
        this.#tries = 0;
        this.#open();
      }
      return;
    }
    clearTimeout(this.#timer);
    // At once, while the phone still lets the page speak.
    this.#socket?.shown(false);
    this.#hidden = setTimeout(() => {
      const socket = this.#socket;
      this.#socket = undefined;
      socket?.close();
      if (this.#status === 'open') this.#set('connecting');
    }, HIDDEN_MS);
  }

  async #pair(code: string): Promise<void> {
    this.#has = false;
    this.#pairing?.abort();
    const pairing = new AbortController();
    this.#pairing = pairing;
    this.#number = null;
    this.#set('connecting');
    await this.#leave();
    const answer = await ask(DOOR.pair, {
      body: { code, model: await model() },
      signal: pairing.signal,
    });
    if (pairing.signal.aborted) return;
    if (answer === null) {
      this.#set('away');
      this.#timer = setTimeout(() => void this.#pair(code), 3000);
      return;
    }
    const said = answer.body as { ticket?: unknown; number?: unknown } | null;
    if (answer.status !== 200 || typeof said?.ticket !== 'string') return this.#unpaired('refused');
    this.#number = typeof said.number === 'string' ? said.number : null;
    this.#set('pairing');
    while (!pairing.signal.aborted) {
      const word = await ask(DOOR.wait, {
        body: { ticket: said.ticket },
        signal: pairing.signal,
        limitMs: WAIT_LIMIT_MS,
      });
      if (pairing.signal.aborted) return;
      if (word === null) {
        await new Promise((done) => setTimeout(done, 1500));
        continue;
      }
      const state = (word.body as { state?: unknown } | null)?.state;
      if (word.status !== 200) return this.#unpaired('refused');
      if (state === 'in') {
        kept.set(PAIRED, '1');
        this.#number = null;
        this.#open();
        return;
      }
    }
  }

  // ------------------------------------------------------------------- rest

  #nameFile(file: { readonly id: string; readonly params: FileParams }): void {
    this.rpc.call('pocket.file', { id: file.id, ...file.params }).catch(() => undefined);
  }

  #set(status: ConnectionStatus): void {
    if (this.#status === status && status !== 'pairing') return;
    this.#status = status;
    this.#tell();
  }

  #tell(): void {
    for (const listener of [...this.#listeners]) listener(this.#status);
  }
}

interface FileParams {
  readonly threadId: string;
  readonly path: string;
  readonly width: number | null;
}

export function openConnection(rpc: RpcClient<Contract>): Connection {
  return new PocketConnection(rpc);
}
