import { SOCKET_PROTOCOL } from '../../shared/pocket';
import { type FrameHead, readFrame } from '../../shared/pocket-frame';
import type { WireMessage } from '../../shared/rpc/protocol';
import type { Transport } from '../../shared/rpc/transport';

/**
 * The page's end of the socket, as the RPC client sees any transport. Three things happen here
 * that the client need not know: frames arrive joined (a list of messages in one), an answer the
 * page already has is said in one word instead of sent again (`known` and `same`), and a socket
 * that died in silence, as they do when a phone slept or changed network, is found by a beat.
 */

/** Why the computer closed the socket, as its close code. */
export const CLOSED = {
  /** The key ended: removed on the computer, or unused too long. */
  removed: 4001,
  /** What the page sent made no sense. */
  nonsense: 4002,
  /** The person turned it off, or the app is closing. */
  off: 4003,
} as const;

const BEAT_MS = 25_000;
/** A beat not answered by then: the socket is dead. Shorter right after the phone woke up. */
const DEAD_MS = 8_000;
const WAKE_MS = 3_000;
const OPEN_MS = 10_000;
/** Answers kept to be told `same`. */
const KEPT = 60;
const KEPT_LENGTH = 2_000_000;

export interface SocketEvents {
  /** The first thing the computer says. */
  readonly hello: (hello: unknown) => void;
  readonly closed: (code: number, opened: boolean) => void;
  /** Anything arrived. */
  readonly heard: () => void;
  /** A picture; the next one is asked for once this settles. */
  readonly frame: (head: FrameHead, picture: Uint8Array<ArrayBuffer>) => Promise<void>;
}

interface Kept {
  readonly tag: string;
  readonly result: unknown;
  readonly length: number;
}

/** Answers of earlier sockets of this page, by what was asked. */
export class Known {
  readonly #kept = new Map<string, Kept>();
  #length = 0;

  tag(key: string): string | undefined {
    return this.#kept.get(key)?.tag;
  }

  /** A copy: what the page does to an answer must not reach the next one. */
  result(key: string): unknown {
    return structuredClone(this.#kept.get(key)?.result);
  }

  keep(key: string, tag: string, result: unknown, length: number): void {
    this.#drop(key);
    if (length > KEPT_LENGTH) return;
    this.#kept.set(key, { tag, result: structuredClone(result), length });
    this.#length += length;
    for (const oldest of this.#kept.keys()) {
      if (this.#kept.size <= KEPT && this.#length <= KEPT_LENGTH) break;
      this.#drop(oldest);
    }
  }

  clear(): void {
    this.#kept.clear();
    this.#length = 0;
  }

  #drop(key: string): void {
    const kept = this.#kept.get(key);
    if (kept === undefined) return;
    this.#length -= kept.length;
    this.#kept.delete(key);
  }
}

type Incoming = Record<string, unknown> & { readonly kind?: unknown };

export class PocketSocket implements Transport {
  readonly #socket: WebSocket;
  readonly #events: SocketEvents;
  readonly #known: Known;
  readonly #asked = new Map<number, string>();
  readonly #closeHandlers: (() => void)[] = [];
  #handler: ((message: unknown) => void) | undefined;
  #waiting: unknown[] = [];
  #opened = false;
  #closed = false;
  #beat: ReturnType<typeof setTimeout> | undefined;
  #dead: ReturnType<typeof setTimeout> | undefined;

  /** `pass`: what opens it where the browser leaves its cookie out. */
  constructor(url: string, known: Known, events: SocketEvents, pass: string | null) {
    this.#known = known;
    this.#events = events;
    this.#socket = pass === null ? new WebSocket(url) : new WebSocket(url, [SOCKET_PROTOCOL, pass]);
    this.#socket.binaryType = 'arraybuffer';
    // One that neither opens nor says anything is as good as closed.
    this.#dead = setTimeout(() => this.#giveUp(), OPEN_MS);
    this.#socket.addEventListener('open', () => {
      this.#opened = true;
      this.#later();
    });
    this.#socket.addEventListener('message', (event: MessageEvent<unknown>) => {
      if (this.#closed) return;
      if (typeof event.data === 'string') this.#read(event.data);
      else if (event.data instanceof ArrayBuffer) void this.#picture(event.data);
    });
    this.#socket.addEventListener('close', (event) => this.#end(event.code));
  }

  send(message: WireMessage): void {
    if (this.#closed || this.#socket.readyState !== WebSocket.OPEN) return;
    let frame: unknown = message;
    if (message.kind === 'request') {
      const key = `${message.method} ${JSON.stringify(message.params) ?? ''}`;
      this.#asked.set(message.id, key);
      const known = this.#known.tag(key);
      if (known !== undefined) frame = { ...message, known };
    }
    this.#socket.send(JSON.stringify(frame));
  }

  receive(handler: (message: unknown) => void): void {
    this.#handler = handler;
    for (const message of this.#waiting.splice(0)) handler(message);
  }

  onClose(handler: () => void): void {
    this.#closeHandlers.push(handler);
  }

  close(): void {
    if (this.#closed) return;
    this.#socket.close(1000);
    this.#end(1000);
  }

  /** The phone is put away, or taken out again: what happens meanwhile is told by a notification. */
  shown(shown: boolean): void {
    if (!this.#closed && this.#socket.readyState === WebSocket.OPEN) {
      this.#socket.send(shown ? '{"kind":"back"}' : '{"kind":"away"}');
    }
  }

  /** Whether it is still there, asked now: the phone woke up, or its network changed. */
  check(): void {
    if (this.#opened && !this.#closed) this.#ask(WAKE_MS);
  }

  async #picture(bytes: ArrayBuffer): Promise<void> {
    this.#hear();
    const read = readFrame(bytes);
    if (read === null) return;
    await this.#events.frame(read.head, read.picture).catch(() => undefined);
    if (this.#closed || this.#socket.readyState !== WebSocket.OPEN) return;
    this.#socket.send(`{"kind":"seen","frame":${read.head.frame}}`);
  }

  #hear(): void {
    this.#events.heard();
    clearTimeout(this.#dead);
    this.#dead = undefined;
    this.#later();
  }

  #read(text: string): void {
    this.#hear();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return;
    }
    const messages = (Array.isArray(data) ? data : [data]) as unknown[];
    for (const message of messages) {
      if (typeof message !== 'object' || message === null) continue;
      this.#take(message as Incoming, text.length);
    }
  }

  #take(message: Incoming, length: number): void {
    if (message.kind === 'beat') return;
    if (message.kind === 'hello') {
      this.#events.hello(message.hello);
      return;
    }
    if (typeof message.id === 'number') {
      const key = this.#asked.get(message.id);
      this.#asked.delete(message.id);
      if (key !== undefined && message.kind === 'same') {
        this.#give({ kind: 'result', id: message.id, result: this.#known.result(key) });
        return;
      }
      if (key !== undefined && message.kind === 'result' && typeof message.tag === 'string') {
        this.#known.keep(key, message.tag, message.result, length);
      }
    }
    this.#give(message);
  }

  #give(message: unknown): void {
    if (this.#handler === undefined) this.#waiting.push(message);
    else this.#handler(message);
  }

  #later(): void {
    clearTimeout(this.#beat);
    this.#beat = setTimeout(() => this.#ask(DEAD_MS), BEAT_MS);
  }

  #ask(limit: number): void {
    if (this.#closed) return;
    this.#socket.send('{"kind":"beat"}');
    clearTimeout(this.#dead);
    this.#dead = setTimeout(() => this.#giveUp(), limit);
  }

  /** A dead socket takes its own long time to say so. */
  #giveUp(): void {
    this.#socket.close();
    this.#end(1006);
  }

  #end(code: number): void {
    if (this.#closed) return;
    this.#closed = true;
    clearTimeout(this.#beat);
    clearTimeout(this.#dead);
    this.#asked.clear();
    this.#events.closed(code, this.#opened);
    for (const handler of this.#closeHandlers) handler();
  }
}
