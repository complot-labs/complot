import { createHash } from 'node:crypto';
import type { WebSocket } from 'ws';
import { type FrameHead, packFrame } from '../../shared/pocket-frame';
import { parseWireMessage, type WireMessage } from '../../shared/rpc/protocol';
import type { Transport } from '../../shared/rpc/transport';
import type { ItemOp } from '../../shared/sessions';

/**
 * One phone's socket, as the RPC server sees any transport. What comes in is read as untrusted:
 * anything that is not a message of the protocol, or comes faster than a person could cause it,
 * ends the socket. What goes out is made for a phone's network: events wait a moment and leave
 * joined, only the last word on a thing is said, and an answer the page already has goes as one
 * word (`same`).
 */

/** The largest message a phone may send: a long letter, with room. Pictures have their own way. */
export const MAX_FRAME = 512 * 1024;
/** Events leave together, this often at most; the first after a quiet moment leaves almost at once. */
const JOIN_MS = 100;
const FIRST_MS = 12;
/** What may wait in the system for a slow network before the rest waits here. */
const FULL_BYTES = 256 * 1024;
/** Output of a terminal that waits here; past it the page is told it missed some. */
const MISSED_CHARS = 128 * 1024;
const QUEUE_MAX = 4000;
/** A phone that answers nothing for this long is not there. */
const PING_MS = 30_000;
/** Asked whether it is there, a phone that is answers within this. */
const THERE_MS = 4000;
const GOODBYE_MS = 2000;
/** Messages at once, and how many more each second. */
const BURST = 120;
const PER_SECOND = 40;

/** As `src/pocket/connection/socket.ts` reads them. */
export const CLOSED = { removed: 4001, nonsense: 4002, off: 4003 } as const;

interface Told {
  readonly topic: string;
  /** Events with the same key: only the last one is worth sending. Null: every one is. */
  readonly key: string | null;
  payload: unknown;
}

/** What names the thing an event is about, for the topics that carry all of it each time. */
const LATEST: Readonly<Record<string, string | null>> = {
  'projects.changed': 'id',
  'sessions.threadChanged': 'id',
  'sessions.providersChanged': null,
  'sessions.limitsChanged': null,
  'code.workspaceChanged': 'threadId',
  'code.turnsChanged': 'threadId',
  'git.statusChanged': 'folder',
  'hosting.pullRequestChanged': 'threadId',
  'ship.pendingMergeChanged': 'threadId',
  'agents.changed': 'id',
  'agents.statusChanged': 'agentId',
  'agents.questionChanged': 'id',
  'agents.attentionChanged': null,
  'agents.draftChanged': 'id',
  'desk.changed': 'id',
  'desk.toolsChanged': null,
  'terminal.changed': 'id',
  'pocket.lookChanged': null,
  'pocket.screenChanged': null,
};

function keyOf(topic: string, payload: unknown): string | null {
  const name = LATEST[topic];
  if (name === undefined) return null;
  if (name === null) return topic;
  const value = (payload as Record<string, unknown> | null)?.[name];
  return typeof value === 'string' ? `${topic} ${value}` : null;
}

interface ItemsChanged {
  readonly threadId: string;
  readonly ops: readonly ItemOp[];
}
interface Output {
  readonly id: string;
  readonly data: string;
  readonly seq: number;
}

/** The same changes, with an item's text said once however many pieces it came in. */
export function joinOps(before: readonly ItemOp[], after: readonly ItemOp[]): ItemOp[] {
  const ops = [...before];
  for (const op of after) {
    const id = op.op === 'append' ? op.id : op.item.id;
    const at = ops.findLastIndex((one) => (one.op === 'append' ? one.id : one.item.id) === id);
    const last = ops[at];
    if (last === undefined || op.op === 'add') ops.push(op);
    else if (op.op === 'append') {
      if (last.op === 'append') ops[at] = { op: 'append', id, text: last.text + op.text };
      else ops.push(op);
    } else {
      // The item whole: what was said of it before in the same breath is in it.
      const added = ops.some((one) => one.op === 'add' && one.item.id === id);
      const kept = ops.filter((one) => (one.op === 'append' ? one.id : one.item.id) !== id);
      const first = ops.findIndex((one) => (one.op === 'append' ? one.id : one.item.id) === id);
      kept.splice(first, 0, added ? { op: 'add', item: op.item } : op);
      ops.splice(0, ops.length, ...kept);
    }
  }
  return ops;
}

export interface LineOptions {
  /** Methods whose answers a page keeps, to be told `same`. */
  readonly keeps: (method: string) => boolean;
  /** The socket ends because of what came in; the reason is for the log and holds none of it. */
  readonly onNonsense: (reason: string) => void;
  /** The page drew that picture (`picture`). */
  readonly onSeen?: (frame: number) => void;
  /** The phone was put away, or taken out again. */
  readonly onShown?: (shown: boolean) => void;
  readonly now?: () => number;
}

export class PhoneLine implements Transport {
  readonly #socket: WebSocket;
  readonly #o: LineOptions;
  readonly #now: () => number;
  readonly #closeHandlers: (() => void)[] = [];
  /** The requests under way whose answer the page may already have. */
  readonly #known = new Map<number, string | null>();
  readonly #ping: ReturnType<typeof setInterval>;
  #handler: ((message: unknown) => void) | undefined;
  #queue: Told[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #sentAt = 0;
  #heard = true;
  /** The page says when the phone is put away, and when it is taken out again. */
  #away = false;
  readonly #answers = new Set<() => void>();
  #closed = false;
  #tokens = BURST;
  #filledAt: number;

  constructor(socket: WebSocket, options: LineOptions) {
    this.#socket = socket;
    this.#o = options;
    this.#now = options.now ?? Date.now;
    this.#filledAt = this.#now();
    socket.on('message', (data: Buffer, binary: boolean) => {
      this.#hear();
      if (binary) this.#nonsense('not text');
      else this.#read(data.toString('utf8'));
    });
    socket.on('pong', () => this.#hear());
    socket.on('close', () => this.#end());
    // Its reason is the network's; the close that follows it is what counts.
    socket.on('error', () => undefined);
    this.#ping = setInterval(() => {
      if (!this.#heard) {
        socket.terminate();
        this.#end();
        return;
      }
      this.#heard = false;
      socket.ping();
    }, PING_MS);
    this.#ping.unref();
  }

  /** The first thing said on it. */
  hello(hello: unknown): void {
    this.#write([JSON.stringify({ kind: 'hello', hello })]);
  }

  send(message: WireMessage): void {
    if (this.#closed) return;
    if (message.kind === 'event') {
      this.#tell(message.topic, message.payload);
      return;
    }
    // An answer is never told before what happened before it.
    this.#flush([this.#answer(message)]);
  }

  /**
   * A picture, by itself and at once: whoever sends it waits for the page to have drawn the one
   * before (`onSeen`), so none ever waits here.
   */
  picture(head: FrameHead, jpeg: Uint8Array): void {
    if (!this.#closed && !this.#away) this.#socket.send(packFrame(head, jpeg));
  }

  /** An event for this page alone. */
  tell(topic: string, payload: unknown): void {
    if (!this.#closed) this.#tell(topic, payload);
  }

  receive(handler: (message: unknown) => void): void {
    this.#handler = handler;
  }

  onClose(handler: () => void): void {
    this.#closeHandlers.push(handler);
  }

  close(): void {
    this.end(CLOSED.off);
  }

  end(code: number): void {
    if (this.#closed) return;
    this.#socket.close(code);
    // One that does not answer its goodbye is not waited for.
    setTimeout(() => this.#socket.terminate(), GOODBYE_MS).unref();
    this.#end();
  }

  /** The page is there, answers now, and is on the phone's screen. */
  async isLookedAt(): Promise<boolean> {
    if (this.#closed || this.#away) return false;
    const answers = await new Promise<boolean>((resolve) => {
      const done = (there: boolean): void => {
        clearTimeout(timer);
        this.#answers.delete(heard);
        resolve(there);
      };
      const heard = (): void => done(true);
      const timer = setTimeout(() => done(false), THERE_MS);
      this.#answers.add(heard);
      this.#socket.ping();
    });
    return answers && !this.#closed && !this.#away;
  }

  #hear(): void {
    this.#heard = true;
    for (const heard of [...this.#answers]) heard();
  }

  // ---------------------------------------------------------------- comes in

  #read(text: string): void {
    if (this.#closed) return;
    const read = this.#message(text);
    if (typeof read === 'string') this.#nonsense(read);
    else if (read !== null) this.#handler?.(read);
  }

  /** A message to pass on, null when it was one of the line's own, or what is wrong with it. */
  #message(text: string): WireMessage | string | null {
    const now = this.#now();
    this.#tokens = Math.min(BURST, this.#tokens + ((now - this.#filledAt) / 1000) * PER_SECOND);
    this.#filledAt = now;
    if (this.#tokens < 1) return 'too fast';
    this.#tokens--;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return 'not JSON';
    }
    const kind = (value as { kind?: unknown } | null)?.kind;
    if (kind === 'beat') {
      this.#flush(['{"kind":"beat"}']);
      return null;
    }
    if (kind === 'away' || kind === 'back') {
      this.#away = kind === 'away';
      this.#o.onShown?.(!this.#away);
      return null;
    }
    if (kind === 'seen') {
      const { frame } = value as { frame?: unknown };
      if (typeof frame === 'number') this.#o.onSeen?.(frame);
      return null;
    }
    const message = parseWireMessage(value);
    if (message === undefined) return 'not a message';
    if (message.kind === 'subscribe' || message.kind === 'unsubscribe') {
      return message.topic.length > 100 ? 'too much' : message;
    }
    if (message.kind !== 'request') return 'not a question';
    if (message.method.length > 100 || this.#known.size > 200) return 'too much';
    if (this.#o.keeps(message.method)) {
      const known = (value as { known?: unknown }).known;
      this.#known.set(message.id, typeof known === 'string' ? known : null);
    }
    return message;
  }

  #nonsense(reason: string): void {
    if (this.#closed) return;
    this.#o.onNonsense(reason);
    this.end(CLOSED.nonsense);
  }

  // ---------------------------------------------------------------- goes out

  #answer(message: WireMessage): string {
    if (message.kind !== 'result' && message.kind !== 'error') return JSON.stringify(message);
    const known = this.#known.get(message.id);
    this.#known.delete(message.id);
    if (known === undefined || message.kind === 'error') return JSON.stringify(message);
    const result = JSON.stringify(message.result) ?? 'null';
    const tag = createHash('sha256').update(result).digest('base64url').slice(0, 22);
    return tag === known
      ? `{"kind":"same","id":${message.id}}`
      : `{"kind":"result","id":${message.id},"tag":"${tag}","result":${result}}`;
  }

  #tell(topic: string, payload: unknown): void {
    if (topic === 'sessions.itemsChanged') {
      const { threadId, ops } = payload as ItemsChanged;
      const before = this.#queue.findLast(
        (told) => told.topic === topic && (told.payload as ItemsChanged).threadId === threadId,
      );
      if (before !== undefined) {
        before.payload = { threadId, ops: joinOps((before.payload as ItemsChanged).ops, ops) };
        return;
      }
    } else if (topic === 'terminal.output') {
      const { id, data, seq } = payload as Output;
      const before = this.#queue.findLast(
        (told) => told.topic === topic && (told.payload as Output).id === id,
      );
      if (before !== undefined) {
        const joined = (before.payload as Output).data + data;
        // Too much for this network: the page sees that some is missing, and asks for the screen.
        before.payload = { id, data: joined.length > MISSED_CHARS ? '' : joined, seq };
        return;
      }
    }
    const key = keyOf(topic, payload);
    if (key !== null) this.#queue = this.#queue.filter((told) => told.key !== key);
    this.#queue.push({ topic, key, payload });
    if (this.#queue.length > QUEUE_MAX) {
      // It cannot keep up at all: it comes back and asks for how things stand.
      this.#socket.terminate();
      this.#end();
      return;
    }
    this.#later();
  }

  #later(): void {
    if (this.#timer !== undefined) return;
    const since = this.#now() - this.#sentAt;
    this.#timer = setTimeout(
      () => {
        this.#timer = undefined;
        if (this.#socket.bufferedAmount > FULL_BYTES) this.#later();
        else this.#flush([]);
      },
      Math.max(FIRST_MS, JOIN_MS - since),
    );
  }

  #flush(after: readonly string[]): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    const events = this.#queue.map(({ topic, payload }) =>
      JSON.stringify({ kind: 'event', topic, payload }),
    );
    this.#queue = [];
    if (events.length + after.length > 0) this.#write([...events, ...after]);
  }

  #write(messages: readonly string[]): void {
    if (this.#closed) return;
    this.#sentAt = this.#now();
    this.#socket.send(messages.length === 1 ? (messages[0] as string) : `[${messages.join(',')}]`);
  }

  #end(): void {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.#ping);
    clearTimeout(this.#timer);
    this.#queue = [];
    this.#known.clear();
    for (const handler of this.#closeHandlers) handler();
  }
}
