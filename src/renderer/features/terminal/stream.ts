import type { TerminalInfo, TerminalOutput } from '../../../shared/terminal';
import { reportError } from '../../lib/errors';
import { host } from '../../lib/host';

/**
 * One subscription per event topic for the whole window, dispatched to the
 * views by session id; and acknowledgements of processed output, sent at most
 * every ACK_MS per session so a flood does not turn into a flood of calls.
 */

type OutputListener = (chunk: TerminalOutput) => void;
type InfoListener = (info: TerminalInfo) => void;
type ExitListener = (exitCode: number | null) => void;

const ACK_MS = 30;

const outputs = new Map<string, Set<OutputListener>>();
const infos = new Map<string, Set<InfoListener>>();
const exits = new Map<string, Set<ExitListener>>();
let subscribed = false;

function ensureSubscribed(): void {
  if (subscribed) return;
  subscribed = true;
  host.on('terminal.output', (chunk) => {
    for (const listener of outputs.get(chunk.id) ?? []) listener(chunk);
  });
  host.on('terminal.changed', (info) => {
    for (const listener of infos.get(info.id) ?? []) listener(info);
  });
  host.on('terminal.exited', ({ id, exitCode }) => {
    for (const listener of exits.get(id) ?? []) listener(exitCode);
  });
}

function add<T>(map: Map<string, Set<T>>, id: string, listener: T): () => void {
  ensureSubscribed();
  let set = map.get(id);
  if (set === undefined) {
    set = new Set();
    map.set(id, set);
  }
  set.add(listener);
  return () => {
    const current = map.get(id);
    current?.delete(listener);
    if (current?.size === 0) map.delete(id);
  };
}

export function onOutput(id: string, listener: OutputListener): () => void {
  return add(outputs, id, listener);
}

export function onInfo(id: string, listener: InfoListener): () => void {
  return add(infos, id, listener);
}

export function onExit(id: string, listener: ExitListener): () => void {
  return add(exits, id, listener);
}

const acks = new Map<string, { seq: number; sent: number; timer: number | undefined }>();

/** Tells the host this window processed output up to `seq`. */
export function acknowledge(id: string, seq: number): void {
  let state = acks.get(id);
  if (state === undefined) {
    state = { seq: 0, sent: 0, timer: undefined };
    acks.set(id, state);
  }
  state.seq = Math.max(state.seq, seq);
  if (state.timer !== undefined) return;
  const entry = state;
  entry.timer = window.setTimeout(() => {
    entry.timer = undefined;
    if (entry.seq <= entry.sent) return;
    entry.sent = entry.seq;
    host.call('terminal.ack', { id, seq: entry.seq }).catch(() => undefined);
  }, ACK_MS);
}

/** Forgets the acknowledgement state of a session (detached or closed). */
export function forgetAcks(id: string): void {
  const state = acks.get(id);
  if (state?.timer !== undefined) window.clearTimeout(state.timer);
  acks.delete(id);
}

/** Sends what the person typed. Calls are ordered by the connection. */
export function sendInput(id: string, data: string): void {
  host.call('terminal.write', { id, data }).catch((error: unknown) => reportError('error', error));
}
