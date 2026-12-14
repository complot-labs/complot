/**
 * Test support: replays a recorded conversation with a tool (a driver's
 * `fixtures/`) in place of the real process. Each started process plays the
 * next recorded connection. A recorded tool line is delivered once every
 * driver line recorded before it has been written again, so the driver has to
 * say the same things, in a compatible order, to hear the same answers. Ids of
 * the driver's requests are mapped onto the recorded replies.
 */

import { readFileSync } from 'node:fs';
import type { LineTransport } from './jsonrpc.ts';
import type { ProcessSpec, ProcessStarter, ToolProcess } from './process.ts';

/**
 * One recorded line: a message to the tool (`out`), from it (`in`), or a line
 * it wrote to its error stream (`err`, in `line`; `msg` is empty).
 */
export interface Recorded {
  readonly conn: number;
  readonly dir: 'in' | 'out' | 'err';
  readonly msg: Record<string, unknown>;
  readonly line?: string;
}

export function loadRecording(path: string): Recorded[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const entry = JSON.parse(line) as Recorded;
      return entry.msg === undefined ? { ...entry, msg: {} } : entry;
    });
}

/** What one replayed process saw. */
export interface ReplayedProcess {
  readonly spec: ProcessSpec;
  /** Every message the driver wrote, parsed. */
  readonly written: Record<string, unknown>[];
  /** Driver messages that matched nothing in the recording. */
  readonly unexpected: Record<string, unknown>[];
  /** Recorded tool lines not delivered yet (the driver stopped early or diverged). */
  pendingIn(): number;
  /** How it ended: by the driver ending its input, or by a kill. */
  ending: 'running' | 'ended' | 'killed';
  /** Gone, however it ended (the recording may end it by itself). */
  closed: boolean;
}

export interface Replay {
  readonly start: ProcessStarter;
  readonly processes: ReplayedProcess[];
}

/** The replayed processes as the dispose contract counts them. */
export function countProcesses(played: Replay): { started: number; running: number } {
  return {
    started: played.processes.length,
    running: played.processes.filter((process) => !process.closed).length,
  };
}

/** Whether a driver line answers to a recorded one. */
export type Matcher = (
  recorded: Record<string, unknown>,
  written: Record<string, unknown>,
) => boolean;

/** JSON-RPC: requests and notifications by method, replies by id. */
export const rpcMatcher: Matcher = (recorded, written) => {
  if (typeof recorded.method === 'string') return recorded.method === written.method;
  return written.method === undefined && recorded.id === written.id;
};

export interface ReplayOptions {
  /** Which recorded connections to play, in order; all of them by default. */
  readonly only?: readonly number[];
  readonly match?: Matcher;
  /** Remaps request ids (JSON-RPC); off for line protocols without ids. */
  readonly ids?: boolean;
  /** How the recorded process ends once its last line is out: 'stay' waits for the driver. */
  readonly afterLast?: 'stay' | 'exit';
}

export function replay(recording: readonly Recorded[], options: ReplayOptions = {}): Replay {
  const match = options.match ?? rpcMatcher;
  const remap = options.ids ?? true;
  const order = [...new Set(recording.map((entry) => entry.conn))].filter(
    (conn) => !options.only || options.only.includes(conn),
  );
  const processes: ReplayedProcess[] = [];

  const start: ProcessStarter = (spec) => {
    const conn = order[processes.length];
    const script = recording.filter((entry) => entry.conn === conn);
    const consumed = new Array<boolean>(script.length).fill(false);
    const ids = new Map<unknown, unknown>();
    let emitAt = 0;
    let scheduled = false;
    const lineListeners: ((line: string) => void)[] = [];
    const closeListeners: ((error: string | null) => void)[] = [];
    const stderrListeners: ((line: string) => void)[] = [];
    const stderr: string[] = [];
    let closed = false;

    const seen: ReplayedProcess = {
      spec,
      written: [],
      unexpected: [],
      pendingIn: () => script.slice(emitAt).filter((entry) => entry.dir === 'in').length,
      ending: 'running',
      closed: false,
    };
    processes.push(seen);

    const close = (error: string | null) => {
      if (closed) return;
      closed = true;
      seen.closed = true;
      for (const listener of closeListeners) listener(error);
    };

    const pump = () => {
      scheduled = false;
      const batch: { readonly err: boolean; readonly line: string }[] = [];
      while (emitAt < script.length) {
        const entry = script[emitAt];
        if (!entry) break;
        if (entry.dir === 'out') {
          if (!consumed[emitAt]) break;
          emitAt++;
          continue;
        }
        if (entry.dir === 'err') {
          batch.push({ err: true, line: entry.line ?? '' });
          emitAt++;
          continue;
        }
        const message = { ...entry.msg };
        if (remap && message.method === undefined && ids.has(message.id)) {
          message.id = ids.get(message.id);
        }
        batch.push({ err: false, line: JSON.stringify(message) });
        emitAt++;
      }
      for (const { err, line } of batch) {
        if (closed) return;
        if (err) stderr.push(line);
        for (const listener of err ? stderrListeners : lineListeners) listener(line);
      }
      if (emitAt >= script.length && options.afterLast === 'exit') setImmediate(() => close(null));
    };

    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      setImmediate(pump);
    };

    const transport: LineTransport = {
      write(line) {
        if (closed) throw new Error('The tool is not running.');
        const message = JSON.parse(line) as Record<string, unknown>;
        seen.written.push(message);
        const index = script.findIndex(
          (entry, at) => !consumed[at] && entry.dir === 'out' && match(entry.msg, message),
        );
        if (index === -1) {
          seen.unexpected.push(message);
          return;
        }
        consumed[index] = true;
        const recordedId = script[index]?.msg.id;
        if (remap && typeof message.method === 'string' && recordedId !== undefined) {
          ids.set(recordedId, message.id);
        }
        schedule();
      },
      onLine(listener) {
        lineListeners.push(listener);
      },
      onClose(listener) {
        closeListeners.push(listener);
      },
      end() {
        if (seen.ending === 'running') seen.ending = 'ended';
        setImmediate(() => close(null));
      },
    };

    schedule();
    const process: ToolProcess = {
      pid: conn === undefined ? null : 90_000 + conn,
      transport,
      stderrTail: () => stderr.slice(-20).join('\n'),
      onStderr: (listener) => {
        stderrListeners.push(listener);
      },
      stop: async () => {
        if (seen.ending === 'running') seen.ending = 'ended';
        close(null);
      },
      kill: async () => {
        if (seen.ending === 'running') seen.ending = 'killed';
        close(null);
      },
    };
    if (conn === undefined) setImmediate(() => close('No recorded connection is left to replay.'));
    return process;
  };

  return { start, processes };
}
