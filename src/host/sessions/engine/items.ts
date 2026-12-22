import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Item, ItemOp, ToolCall, ToolDetail } from '../../../shared/sessions';
import type { SessionStore } from './store';

/** An item before the log gives it an id, a sequence number and a time. */
export type ItemInit = Item extends infer I
  ? I extends Item
    ? Omit<I, 'id' | 'seq' | 'at'> & { readonly at?: number }
    : never
  : never;

export interface Timers {
  setTimeout(task: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const realTimers: Timers = {
  setTimeout: (task, ms) => {
    const handle = setTimeout(task, ms);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Renderer batches: at most ~30 a second per thread. The interval is counted from the batch
 * before: what comes after a quiet moment leaves in the next turn of the loop (what the same
 * turn brings still leaves together), so a tool that hands over a piece now and then is not
 * held back for the length of an interval each time.
 */
export const EMIT_INTERVAL_MS = 33;
/** Streaming text reaches the database at most this often (and at block end). */
export const WRITE_INTERVAL_MS = 250;
/** Tool output kept in the row; the rest goes to a file. */
export const OUTPUT_LIMIT = 64 * 1024;

type Pending =
  | { readonly kind: 'add' | 'replace'; readonly id: string }
  | { kind: 'append'; readonly id: string; text: string };

/**
 * Ordered, coalesced item changes waiting to be published. Adds and replaces
 * are published with the item as it is at flush time, so appends to an item
 * that is already in the batch fold into it.
 */
export class PendingOps {
  #entries: Pending[] = [];

  get size(): number {
    return this.#entries.length;
  }

  add(id: string): void {
    this.#entries.push({ kind: 'add', id });
  }

  replace(id: string): void {
    if (this.#entries.some((entry) => entry.id === id && entry.kind !== 'append')) {
      this.#entries = this.#entries.filter((entry) => entry.id !== id || entry.kind !== 'append');
      return;
    }
    this.#entries = this.#entries.filter((entry) => entry.id !== id);
    this.#entries.push({ kind: 'replace', id });
  }

  append(id: string, text: string): void {
    if (text === '') return;
    let pendingAppend: { kind: 'append'; text: string } | undefined;
    for (const entry of this.#entries) {
      if (entry.id !== id) continue;
      if (entry.kind !== 'append') return; // the snapshot at flush carries it
      pendingAppend = entry;
    }
    if (pendingAppend !== undefined) pendingAppend.text += text;
    else this.#entries.push({ kind: 'append', id, text });
  }

  take(lookup: (id: string) => Item | undefined): ItemOp[] {
    const entries = this.#entries;
    this.#entries = [];
    const ops: ItemOp[] = [];
    for (const entry of entries) {
      if (entry.kind === 'append') {
        ops.push({ op: 'append', id: entry.id, text: entry.text });
        continue;
      }
      const item = lookup(entry.id);
      if (item !== undefined) ops.push({ op: entry.kind, item });
    }
    return ops;
  }
}

export interface ItemLogOptions {
  readonly store: SessionStore;
  readonly threadId: string;
  /** Folder for full tool outputs of this thread. */
  readonly outputDir: string;
  readonly publish: (ops: readonly ItemOp[]) => void;
  readonly timers?: Timers;
  readonly now?: () => number;
}

/**
 * The live items of one thread: assigns sequence numbers, keeps streaming
 * text in memory, writes it to the database at most every 250 ms (and at
 * once when asked), and publishes batched ops at most every 33 ms: the first
 * after a quiet moment at once, the next ones an interval apart.
 */
export class ItemLog {
  readonly #options: ItemLogOptions;
  readonly #timers: Timers;
  readonly #now: () => number;
  readonly #live = new Map<string, Item>();
  readonly #dirty = new Set<string>();
  readonly #fullOutputs = new Map<string, string>();
  readonly #pending = new PendingOps();
  #seq: number;
  #emitTimer: unknown = null;
  /** When the last batch left, on the clock that only goes forward. */
  #emittedAt = Number.NEGATIVE_INFINITY;
  #writeTimer: unknown = null;
  #closed = false;

  constructor(options: ItemLogOptions) {
    this.#options = options;
    this.#timers = options.timers ?? realTimers;
    this.#now = options.now ?? Date.now;
    this.#seq = options.store.maxSeq(options.threadId);
  }

  get(id: string): Item | undefined {
    return this.#live.get(id) ?? this.#options.store.getItem(this.#options.threadId, id);
  }

  /** `id`: the one its sender already drew it under, unless something here has it. */
  add(init: ItemInit, id?: string): Item {
    const item = {
      ...init,
      id: id === undefined || this.get(id) !== undefined ? crypto.randomUUID() : id,
      seq: ++this.#seq,
      at: init.at ?? this.#now(),
    } as Item;
    const stored = this.#bound(item);
    this.#options.store.insertItem(this.#options.threadId, stored);
    this.#live.set(item.id, stored);
    this.#pending.add(item.id);
    this.#scheduleEmit();
    return stored;
  }

  /** Replaces an item; written to the database with the next write. */
  replace(item: Item): Item {
    const stored = this.#bound(item);
    this.#live.set(item.id, stored);
    this.#dirty.add(item.id);
    this.#pending.replace(item.id);
    this.#scheduleWrite();
    this.#scheduleEmit();
    return stored;
  }

  /** Streams text into a `text` or `reasoning` item. */
  append(id: string, delta: string): void {
    const item = this.get(id);
    if (item === undefined || (item.kind !== 'text' && item.kind !== 'reasoning')) return;
    if (delta === '') return;
    this.#live.set(id, { ...item, text: item.text + delta });
    this.#dirty.add(id);
    this.#pending.append(id, delta);
    this.#scheduleWrite();
    this.#scheduleEmit();
  }

  /** Writes every pending change to the database now. */
  write(): void {
    if (this.#writeTimer !== null) {
      this.#timers.clearTimeout(this.#writeTimer);
      this.#writeTimer = null;
    }
    if (this.#dirty.size === 0 && this.#fullOutputs.size === 0) return;
    const ids = [...this.#dirty];
    this.#dirty.clear();
    this.#options.store.transaction(() => {
      for (const id of ids) {
        const item = this.#live.get(id);
        if (item !== undefined) this.#options.store.saveItem(this.#options.threadId, item);
      }
    });
    for (const [id, text] of this.#fullOutputs) {
      mkdirSync(this.#options.outputDir, { recursive: true });
      writeFileSync(join(this.#options.outputDir, `${id}.txt`), text, 'utf8');
    }
    this.#fullOutputs.clear();
  }

  /** Publishes pending ops now. */
  emit(): void {
    if (this.#emitTimer !== null) {
      this.#timers.clearTimeout(this.#emitTimer);
      this.#emitTimer = null;
    }
    if (this.#pending.size === 0) return;
    const ops = this.#pending.take((id) => this.get(id));
    if (ops.length === 0) return;
    this.#emittedAt = performance.now();
    this.#options.publish(ops);
  }

  /** Writes and publishes everything, then forgets the live copies (they are in the database). */
  settle(): void {
    this.write();
    this.emit();
    this.#live.clear();
  }

  close(): void {
    this.settle();
    this.#closed = true;
  }

  /** Removes this thread's saved outputs. */
  static removeOutputs(outputDir: string): void {
    rmSync(outputDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }

  #scheduleEmit(): void {
    if (this.#closed || this.#emitTimer !== null) return;
    const since = performance.now() - this.#emittedAt;
    const wait = Math.min(EMIT_INTERVAL_MS, Math.max(0, EMIT_INTERVAL_MS - since));
    this.#emitTimer = this.#timers.setTimeout(() => {
      this.#emitTimer = null;
      this.emit();
    }, wait);
  }

  #scheduleWrite(): void {
    if (this.#closed || this.#writeTimer !== null) return;
    this.#writeTimer = this.#timers.setTimeout(() => {
      this.#writeTimer = null;
      this.write();
    }, WRITE_INTERVAL_MS);
  }

  /** Keeps long tool output out of the row: the tail stays, the whole goes to a file. */
  #bound(item: Item): Item {
    if (item.kind !== 'tool' || item.tool.detail === null) return item;
    const { detail, full } = boundDetail(item.tool.detail);
    if (full === null) return item;
    this.#fullOutputs.set(item.id, full);
    const tool: ToolCall = { ...item.tool, detail };
    return { ...item, tool };
  }
}

/** Bounds the large parts of a tool's detail. Returns the full text when it was cut. */
export function boundDetail(detail: ToolDetail): { detail: ToolDetail; full: string | null } {
  switch (detail.type) {
    case 'command':
      if (detail.output.length <= OUTPUT_LIMIT) return { detail, full: null };
      return {
        detail: { ...detail, output: tail(detail.output, OUTPUT_LIMIT), truncated: true },
        full: detail.output,
      };
    case 'edit':
      if (detail.patch === null || detail.patch.length <= OUTPUT_LIMIT) {
        return { detail, full: null };
      }
      return {
        detail: { ...detail, patch: detail.patch.slice(0, OUTPUT_LIMIT) },
        full: detail.patch,
      };
    case 'generic': {
      const input = detail.input.length > OUTPUT_LIMIT;
      const output = detail.output !== null && detail.output.length > OUTPUT_LIMIT;
      if (!input && !output) return { detail, full: null };
      return {
        detail: {
          ...detail,
          input: input ? detail.input.slice(0, OUTPUT_LIMIT) : detail.input,
          output:
            output && detail.output !== null ? tail(detail.output, OUTPUT_LIMIT) : detail.output,
        },
        full: output ? detail.output : detail.input,
      };
    }
    default:
      return { detail, full: null };
  }
}

/** The last `limit` characters, starting at a line break when one is near. */
function tail(text: string, limit: number): string {
  const cut = text.slice(text.length - limit);
  const newline = cut.indexOf('\n');
  return newline >= 0 && newline < 512 ? cut.slice(newline + 1) : cut;
}
