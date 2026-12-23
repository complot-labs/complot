/**
 * A place whose terminal is on its way: since when, and what is typed into it. The line is kept
 * under the name of the place (then of its terminal) and given to the program once there is one,
 * with no Enter in it.
 */
import { DESK_LIMITS } from '../../../shared/desk';
import { host } from '../../lib/host';

const typed = new Map<string, string>();
/** Since when each place has said that it is on its way. */
const waiting = new Map<string, number>();

/** For how long a place has said that it is on its way (ms); from now when it did not yet. */
export function waitedFor(name: string): number {
  const now = performance.now();
  const since = waiting.get(name) ?? now;
  waiting.set(name, since);
  return now - since;
}

/** It says so, or did a moment ago under another part of the place. */
export const isWaiting = (name: string): boolean => waiting.has(name);

/** Its program drew something. */
export function arrived(name: string): void {
  waiting.delete(name);
}

export const earlyOf = (name: string): string => typed.get(name) ?? '';

/** What stands in the field now: one line, whatever was pasted. */
export function keepEarly(name: string, text: string): void {
  const line = text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').slice(0, DESK_LIMITS.early);
  if (line === '') typed.delete(name);
  else typed.set(name, line);
}

/** It did not start, or it sleeps: nobody is there for it. */
export function dropEarly(name: string): void {
  typed.delete(name);
  waiting.delete(name);
}

/** An empty place became the terminal chosen in it. */
export function moveEarly(from: string, to: string): void {
  if (from === to) return;
  const text = typed.get(from);
  const since = waiting.get(from);
  if (text !== undefined) typed.set(to, text);
  if (since !== undefined) waiting.set(to, since);
  typed.delete(from);
  waiting.delete(from);
}

/** Its session is there: the program gets the line once it reads, or now when it does already. */
export function giveEarly(id: string, session: string, starting: boolean): void {
  const text = earlyOf(id);
  typed.delete(id);
  if (text.trim() === '') return;
  const write = (): Promise<unknown> => host.call('terminal.write', { id: session, data: text });
  // It may have begun to read this very instant.
  (starting ? host.call('desk.early', { id, text }).catch(write) : write()).catch(() => undefined);
}
