/**
 * Test support: replays a recorded conversation with the tool (see
 * `fixtures/`) in place of the real process. Each started connection plays
 * the next recorded connection. A recorded tool line is delivered once every
 * driver line recorded before it has been written again, so the driver has
 * to say the same things, in a compatible order, to hear the same answers.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerStarter } from './connection.ts';
import type { LineTransport } from './jsonrpc.ts';
import type { ServerProcess } from './process.ts';

export interface Recorded {
  readonly conn: number;
  readonly dir: 'in' | 'out';
  readonly msg: Record<string, unknown>;
}

export function loadFixture(name: string): Recorded[] {
  const text = readFileSync(join(import.meta.dirname, 'fixtures', `${name}.jsonl`), 'utf8');
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Recorded);
}

/** What one replayed connection saw. */
export interface ReplayedConnection {
  /** Every message the driver wrote, parsed. */
  readonly written: Record<string, unknown>[];
  /** Driver messages that matched nothing in the recording. */
  readonly unexpected: Record<string, unknown>[];
  /** Recorded tool lines not delivered yet (the driver stopped early or diverged). */
  pendingIn(): number;
  ended: boolean;
  /** Gone, however it ended. */
  closed: boolean;
}

export interface Replay {
  readonly starter: ServerStarter;
  readonly connections: ReplayedConnection[];
  /** Start options of each connection, in order. */
  readonly starts: { cwd: string; env: Readonly<Record<string, string>> }[];
}

function sameRequest(recorded: Record<string, unknown>, written: Record<string, unknown>): boolean {
  if (typeof recorded.method === 'string') return recorded.method === written.method;
  return written.method === undefined && recorded.id === written.id;
}

/** The replayed connections as the dispose contract counts them. */
export function countConnections(played: Replay): { started: number; running: number } {
  return {
    started: played.connections.length,
    running: played.connections.filter((connection) => !connection.closed).length,
  };
}

export function replay(recording: readonly Recorded[], only?: readonly number[]): Replay {
  const order = [...new Set(recording.map((entry) => entry.conn))].filter(
    (conn) => !only || only.includes(conn),
  );
  const connections: ReplayedConnection[] = [];
  const starts: Replay['starts'] = [];

  const starter: ServerStarter = ({ cwd, env }) => {
    starts.push({ cwd, env });
    const conn = order[connections.length];
    const script = recording.filter((entry) => entry.conn === conn);
    const consumed = new Array<boolean>(script.length).fill(false);
    const ids = new Map<unknown, unknown>();
    let emitAt = 0;
    let scheduled = false;
    const lineListeners: ((line: string) => void)[] = [];
    const closeListeners: ((error: string | null) => void)[] = [];
    let closed = false;

    const seen: ReplayedConnection = {
      written: [],
      unexpected: [],
      pendingIn: () => script.slice(emitAt).filter((entry) => entry.dir === 'in').length,
      ended: false,
      closed: false,
    };
    connections.push(seen);

    const close = (error: string | null) => {
      if (closed) return;
      closed = true;
      seen.closed = true;
      for (const listener of closeListeners) listener(error);
    };

    const pump = () => {
      scheduled = false;
      const batch: string[] = [];
      while (emitAt < script.length) {
        const entry = script[emitAt];
        if (!entry) break;
        if (entry.dir === 'out') {
          if (!consumed[emitAt]) break;
          emitAt++;
          continue;
        }
        const message = { ...entry.msg };
        if (message.method === undefined && message.id !== undefined && ids.has(message.id)) {
          message.id = ids.get(message.id);
        }
        batch.push(JSON.stringify(message));
        emitAt++;
      }
      for (const line of batch) {
        if (closed) return;
        for (const listener of lineListeners) listener(line);
      }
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
          (entry, at) => !consumed[at] && entry.dir === 'out' && sameRequest(entry.msg, message),
        );
        if (index === -1) {
          seen.unexpected.push(message);
          return;
        }
        consumed[index] = true;
        const recordedId = script[index]?.msg.id;
        if (typeof message.method === 'string' && recordedId !== undefined) {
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
        seen.ended = true;
        setImmediate(() => close(null));
      },
    };

    schedule();
    const server: ServerProcess & { crash(reason: string): void } = {
      pid: null,
      transport,
      stderrTail: () => '',
      async stop() {
        transport.end();
        await new Promise((done) => setImmediate(done));
      },
      async kill() {
        close(null);
      },
      crash: (reason) => close(reason),
    };
    return server;
  };

  return { starter, connections, starts };
}
