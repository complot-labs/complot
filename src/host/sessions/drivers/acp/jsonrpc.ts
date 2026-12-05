/**
 * A JSON-RPC 2.0 peer over newline-delimited JSON, as agents speak it on
 * stdio: one object per line. Both sides send requests: the driver calls the
 * agent's methods, and the agent asks the driver for permissions. Lines are
 * bounded so a runaway payload cannot exhaust memory.
 */

export type RequestId = number | string;

/** One line in, one line out. The process wrapper and the test replayer both provide it. */
export interface LineTransport {
  write(line: string): void;
  onLine(listener: (line: string) => void): void;
  /** Called once when the other side is gone; `error` is null for a clean end. */
  onClose(listener: (error: string | null) => void): void;
  /** Ends the input stream; the tool exits when it sees the end. */
  end(): void;
}

export interface RpcLog {
  debug(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
}

export interface RpcHandlers {
  onNotification(method: string, params: unknown): void;
  /** Answers a request from the agent. Throw an `RpcFailure` to answer with an error. */
  onRequest(method: string, params: unknown): Promise<unknown>;
}

/** A request the other side answered with an error. */
export class RpcFailure extends Error {
  readonly code: number;
  readonly method: string;
  readonly data: unknown;
  constructor(method: string, code: number, message: string, data: unknown = null) {
    super(message);
    this.name = 'RpcFailure';
    this.code = code;
    this.method = method;
    this.data = data;
  }
}

/** The connection is gone; every pending call fails with this. */
export class RpcClosed extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RpcClosed';
  }
}

export const METHOD_NOT_FOUND = -32601;
export const INTERNAL_ERROR = -32603;

interface Pending {
  readonly method: string;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout> | null;
}

export class RpcPeer {
  private readonly pending = new Map<RequestId, Pending>();
  private nextId = 1;
  private closedWith: RpcClosed | null = null;
  private readonly closeListeners: ((error: string | null) => void)[] = [];
  private readonly transport: LineTransport;
  private readonly handlers: RpcHandlers;
  private readonly log: RpcLog;

  constructor(transport: LineTransport, handlers: RpcHandlers, log: RpcLog) {
    this.transport = transport;
    this.handlers = handlers;
    this.log = log;
    transport.onLine((line) => this.receive(line));
    transport.onClose((error) => this.shutdown(error));
  }

  get closed(): boolean {
    return this.closedWith !== null;
  }

  /** Calls a method of the agent. `timeoutMs: 0` waits forever. */
  request<T>(method: string, params: unknown, timeoutMs = 60_000): Promise<T> {
    if (this.closedWith) return Promise.reject(this.closedWith);
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new RpcFailure(method, 0, `${method} timed out after ${timeoutMs} ms`));
            }, timeoutMs)
          : null;
      this.pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params: params ?? {} });
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closedWith) return;
    this.send({ jsonrpc: '2.0', method, params: params ?? {} });
  }

  /** Called once when the connection ends, with the transport's reason. */
  onClose(listener: (error: string | null) => void): void {
    if (this.closedWith) listener(this.closedWith.message);
    else this.closeListeners.push(listener);
  }

  /** Ends the input; the agent sees end of file and exits. */
  end(): void {
    this.transport.end();
  }

  private send(message: object): void {
    try {
      this.transport.write(JSON.stringify(message));
    } catch (error) {
      this.shutdown(error instanceof Error ? error.message : String(error));
    }
  }

  private receive(line: string): void {
    if (line.trim() === '') return;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.log.debug('acp: a line from the tool is not JSON', { length: line.length });
      return;
    }
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return;
    const record = message as Record<string, unknown>;
    const id = record.id;
    const method = record.method;
    const hasId = typeof id === 'number' || typeof id === 'string';
    if (typeof method === 'string' && hasId) {
      void this.answer(id, method, record.params);
    } else if (typeof method === 'string') {
      try {
        this.handlers.onNotification(method, record.params);
      } catch (error) {
        this.log.warn('acp: a notification handler failed', {
          method,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (hasId) {
      this.settle(id, record.result, record.error);
    }
  }

  private settle(id: RequestId, result: unknown, error: unknown): void {
    const entry = this.pending.get(id);
    if (!entry) {
      // Some agents answer requests nobody here sent; they are not ours to settle.
      this.log.debug('acp: a reply matched no request', { id: String(id) });
      return;
    }
    this.pending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    if (error !== undefined && error !== null) {
      const failure = error as { code?: unknown; message?: unknown; data?: unknown };
      entry.reject(
        new RpcFailure(
          entry.method,
          typeof failure.code === 'number' ? failure.code : INTERNAL_ERROR,
          typeof failure.message === 'string' ? failure.message : 'The tool reported an error.',
          failure.data ?? null,
        ),
      );
      return;
    }
    entry.resolve(result);
  }

  private async answer(id: RequestId, method: string, params: unknown): Promise<void> {
    try {
      const result = await this.handlers.onRequest(method, params);
      this.send({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (error) {
      const code = error instanceof RpcFailure ? error.code : INTERNAL_ERROR;
      const message = error instanceof Error ? error.message : String(error);
      this.send({ jsonrpc: '2.0', id, error: { code, message } });
    }
  }

  private shutdown(error: string | null): void {
    if (this.closedWith) return;
    this.closedWith = new RpcClosed(error ?? 'The tool closed the connection.');
    for (const [id, entry] of this.pending) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(this.closedWith);
      this.pending.delete(id);
    }
    for (const listener of this.closeListeners.splice(0)) listener(error);
  }
}

/**
 * Splits a text stream into lines, skipping blank ones. A line longer than `maxLine` characters is
 * dropped whole (the reader is told its length), never buffered without end.
 */
export function lineSplitter(
  onLine: (line: string) => void,
  onOversized: (length: number) => void,
  maxLine = 32 * 1024 * 1024,
): (chunk: string) => void {
  let buffer = '';
  let dropping = 0;
  return (chunk) => {
    let start = 0;
    for (;;) {
      const newline = chunk.indexOf('\n', start);
      if (newline === -1) {
        const rest = chunk.slice(start);
        if (dropping > 0) dropping += rest.length;
        else if (buffer.length + rest.length > maxLine) {
          dropping = buffer.length + rest.length;
          buffer = '';
        } else buffer += rest;
        return;
      }
      const piece = chunk.slice(start, newline);
      start = newline + 1;
      if (dropping > 0) {
        onOversized(dropping + piece.length);
        dropping = 0;
        continue;
      }
      if (buffer.length + piece.length > maxLine) {
        onOversized(buffer.length + piece.length);
        buffer = '';
        continue;
      }
      const line = buffer + piece;
      buffer = '';
      const clean = line.endsWith('\r') ? line.slice(0, -1) : line;
      if (clean.trim() !== '') onLine(clean);
    }
  };
}
