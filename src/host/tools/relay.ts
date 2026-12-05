import { type ChildProcess, spawn } from 'node:child_process';
import type { Logger } from '../../node/log';
import { killProcessTree } from '../sessions/drivers/lifecycle';

/**
 * A connected app started by a local command, relayed through the hub: the
 * coding tool reaches it at a loopback address behind the grant's token, the
 * hub starts the command on first use, speaks newline-delimited JSON-RPC to
 * it over stdio, and stops it (by the PID it started, with its tree) when the
 * grant ends. The app's secret values go only into that process's
 * environment: never into what a session is handed, never into a tool's
 * configuration, never onto a command line.
 *
 * What a plain request/answer relay cannot carry is refused plainly: the
 * app's own requests to the client (roots, sampling) get "not supported", its
 * notifications are dropped.
 */

export interface RelaySpec {
  /** The server's name as the coding tool shows it (`app-notes`). */
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string | null;
  /** Its secret environment values, given only to the process. */
  readonly env: Readonly<Record<string, string>>;
}

type JsonRpcId = string | number;
export type RelayAnswer =
  | { jsonrpc: '2.0'; id: JsonRpcId | null; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId | null; error: { code: number; message: string } };

const START_MS = 20_000;
const LINE_LIMIT = 8 * 1024 * 1024;
const PROTOCOL = '2025-06-18';

/**
 * The environment of a command app: the host's own, without the app's
 * variables (`COMPLOT_…`: data folders, test hooks), plus the app's secrets.
 */
export function appEnvironment(secrets: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.toUpperCase().startsWith('COMPLOT_')) env[key] = value;
  }
  return { ...env, ...secrets };
}

interface Pending {
  readonly resolve: (message: Record<string, unknown>) => void;
  readonly reject: (error: Error) => void;
}

export class StdioRelay {
  readonly spec: RelaySpec;
  readonly #log: Logger;
  #child: ChildProcess | null = null;
  #ready: Promise<unknown> | null = null;
  readonly #pending = new Map<number, Pending>();
  /** The tool's calls in flight, by the tool's own id, for its `notifications/cancelled`. */
  readonly #calls = new Map<string, AbortController>();
  #next = 1;
  #closed = false;

  constructor(spec: RelaySpec, log: Logger) {
    this.spec = spec;
    this.#log = log;
  }

  /** Answers one JSON-RPC message of the coding tool; `null` for notifications. */
  async dispatch(
    message: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<RelayAnswer | null> {
    const id = message.id;
    const isRequest = typeof id === 'string' || typeof id === 'number';
    const method = typeof message.method === 'string' ? message.method : null;
    if (method === null) return null;
    if (!isRequest) {
      if (method === 'notifications/cancelled') this.#cancel(message.params);
      // The relay sends `initialized` itself, once; other notifications go through.
      else if (method !== 'notifications/initialized' && this.#child !== null) this.#write(message);
      return null;
    }
    const key = String(id);
    const call = new AbortController();
    const forward = () => call.abort();
    signal.addEventListener('abort', forward, { once: true });
    this.#calls.set(key, call);
    try {
      const init = await this.#initialized(method === 'initialize' ? message.params : null);
      if (method === 'initialize') return { jsonrpc: '2.0', id, result: init };
      const answer = await this.#request(method, message.params, call.signal);
      if ('error' in answer && typeof answer.error === 'object' && answer.error !== null) {
        const error = answer.error as { code?: unknown; message?: unknown };
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: typeof error.code === 'number' ? error.code : -32603,
            message: typeof error.message === 'string' ? error.message : 'The app failed',
          },
        };
      }
      return { jsonrpc: '2.0', id, result: answer.result ?? {} };
    } catch (error) {
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      };
    } finally {
      signal.removeEventListener('abort', forward);
      if (this.#calls.get(key) === call) this.#calls.delete(key);
    }
  }

  /** Stops the process by its PID, with its tree. Idempotent. */
  async close(): Promise<void> {
    this.#closed = true;
    const child = this.#child;
    this.#reset(new Error(`The app ${this.spec.name} was stopped`));
    if (child !== null) await killProcessTree(child);
  }

  /** The app's answer to `initialize`, asked once per process (with the first caller's params). */
  #initialized(params: unknown): Promise<unknown> {
    if (this.#ready !== null) return this.#ready;
    const ready = (async () => {
      this.#start();
      const asked =
        typeof params === 'object' && params !== null
          ? params
          : {
              protocolVersion: PROTOCOL,
              capabilities: {},
              clientInfo: { name: 'complot', version: '1' },
            };
      const answer = await this.#request('initialize', asked, AbortSignal.timeout(START_MS));
      if ('error' in answer && answer.error !== undefined) {
        const text = (answer.error as { message?: unknown }).message;
        throw new Error(`The app ${this.spec.name} refused to start: ${String(text)}`);
      }
      this.#write({ jsonrpc: '2.0', method: 'notifications/initialized' });
      return answer.result ?? {};
    })();
    this.#ready = ready;
    ready.catch(() => {
      if (this.#ready === ready) this.#ready = null;
    });
    return ready;
  }

  #start(): void {
    if (this.#closed) throw new Error(`The app ${this.spec.name} was stopped`);
    if (this.#child !== null) return;
    const child = spawn(this.spec.command, [...this.spec.args], {
      cwd: this.spec.cwd ?? undefined,
      env: appEnvironment(this.spec.env),
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    this.#child = child;
    this.#log.info('relay started', { app: this.spec.name, pid: child.pid ?? null });
    let buffer = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > LINE_LIMIT) {
        buffer = '';
        void this.#gone(child, new Error(`The app ${this.spec.name} answered too much`));
        return;
      }
      let index = buffer.indexOf('\n');
      while (index >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf('\n');
        if (line !== '') this.#line(line);
      }
    });
    child.stdin?.on('error', () => undefined);
    child.on('error', (error) => {
      void this.#gone(
        child,
        new Error(`The app ${this.spec.name} did not start: ${error.message}`),
      );
    });
    child.on('exit', () => {
      void this.#gone(child, new Error(`The app ${this.spec.name} stopped`));
    });
  }

  /** The process ended or failed: its calls fail, and the next call starts it again. */
  async #gone(child: ChildProcess, error: Error): Promise<void> {
    if (this.#child !== child) return;
    this.#reset(error);
    await killProcessTree(child);
  }

  #reset(error: Error): void {
    this.#child = null;
    this.#ready = null;
    for (const pending of this.#pending.values()) pending.reject(error);
    this.#pending.clear();
  }

  #line(line: string): void {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return; // not protocol: some apps log to stdout
    }
    const id = message.id;
    if (typeof message.method === 'string') {
      // The app asks the client something: a request/answer relay cannot carry it.
      if (typeof id === 'string' || typeof id === 'number') {
        this.#write({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: 'Not supported through this relay' },
        });
      }
      return;
    }
    if (typeof id !== 'number') return;
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    pending.resolve(message);
  }

  #request(method: string, params: unknown, signal: AbortSignal): Promise<Record<string, unknown>> {
    this.#start();
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (!this.#pending.delete(id)) return;
        this.#write({
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: { requestId: id },
        });
        reject(new Error('Cancelled'));
      };
      if (signal.aborted) {
        reject(new Error('Cancelled'));
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      this.#pending.set(id, {
        resolve: (message) => {
          signal.removeEventListener('abort', onAbort);
          resolve(message);
        },
        reject: (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      });
      this.#write({
        jsonrpc: '2.0',
        id,
        method,
        ...(params === undefined || params === null ? {} : { params }),
      });
    });
  }

  /** The tool cancelled one of its calls: the app hears it under the relay's own id. */
  #cancel(params: unknown): void {
    const target = (params as { requestId?: unknown } | null)?.requestId;
    if (typeof target === 'string' || typeof target === 'number') {
      this.#calls.get(String(target))?.abort();
    }
  }

  #write(message: unknown): void {
    const stdin = this.#child?.stdin;
    if (stdin === undefined || stdin === null || stdin.destroyed) return;
    stdin.write(`${JSON.stringify(message)}\n`);
  }
}
