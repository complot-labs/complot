import { createHash } from 'node:crypto';

/**
 * What a program in a terminal says about itself, over the two published escape sequences made
 * for it. The host's emulator is the terminal that answers and reads them, window or no window.
 *
 *  - Program status (OSC 7501): `ESC ] 7501 ; state=working:app=… ST`. A program first asks whether
 *    the terminal takes it (`?`) and stays silent without the answer. Seen on 2026-12-22 from Claude
 *    Code 2.1.356, Codex 0.179.0, OpenCode 2.6.7 and Antigravity 1.6.2; Pi 1.11.0 documents it.
 *  - Program resume (OSC 7577): the command that brings the program's conversation back, signed with
 *    a token only its own terminal gave it (`OSC7577_TOKEN`). Pi 1.11.0 documents it. The command is
 *    never run: whoever listens takes the conversation's id out of it.
 *
 * Pure: the session feeds it, `session.ts`.
 */

export const STATUS_OSC = 7501;
export const RESUME_OSC = 7577;
export const RESUME_TOKEN = 'OSC7577_TOKEN';

/** The answer to `?`: the protocol's own lists. */
export const STATUS_ANSWER =
  '\u001b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\u001b\\';

export type ProgramState = 'idle' | 'working' | 'done' | 'blocked' | 'error';

export interface ProgramStatus {
  /** `clear`: the record it names is gone (every one, without an id). */
  readonly state: ProgramState | 'clear';
  /** A part of the program (OpenCode: one of its sessions); null: the program itself. */
  readonly id: string | null;
  /** What a blocked one waits for: `permission`, `question`, `auth`. */
  readonly kind: string | null;
  readonly title: string | null;
  readonly message: string | null;
}

const STATES: ReadonlySet<string> = new Set([
  'idle',
  'working',
  'done',
  'blocked',
  'error',
  'clear',
]);
const MAX_REPORT = 4096;
const ID = /^[A-Za-z0-9_.+/-]{1,128}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const CLOCK_WINDOW_S = 60;

/** Free text of a report: base64 of UTF-8, one line without control characters. */
function words(value: string | undefined): string | null | undefined {
  if (value === undefined || value === '') return null;
  if (!BASE64.test(value)) return undefined;
  const text = Buffer.from(value, 'base64').toString('utf8');
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a report with one is refused whole.
  if (/[\u0000-\u001f\u007f-\u009f\ufffd]/.test(text)) return undefined;
  // Marks that turn the reading direction have no place in a name or a sentence shown elsewhere.
  return text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim() || null;
}

function pairs(payload: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const pair of payload.split(':')) {
    const at = pair.indexOf('=');
    if (at > 0 && /^[a-z]+$/.test(pair.slice(0, at))) {
      found.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }
  return found;
}

/** Reads one report; `query` when the program asks for support, null for anything else. */
export function parseStatus(payload: string): ProgramStatus | 'query' | null {
  const body = payload.trim();
  if (body === '?') return 'query';
  if (body.startsWith('?') || body.length > MAX_REPORT) return null;
  const found = pairs(body);
  const state = found.get('state');
  if (state === undefined || !STATES.has(state)) return null;
  const id = found.get('id');
  if (id !== undefined && !ID.test(id)) return null;
  const title = words(found.get('title'));
  const message = words(found.get('msg'));
  if (title === undefined || message === undefined) return null;
  return {
    state: state as ProgramStatus['state'],
    id: id ?? null,
    kind: state === 'blocked' ? (found.get('kind') ?? null) : null,
    title,
    message,
  };
}

export interface ProgramResume {
  /** Null: there is nothing to come back to now. */
  readonly argv: readonly string[] | null;
}

/** Reads one report signed with this terminal's token; null for any other. */
export function parseResume(
  payload: string,
  token: string,
  now: number = Date.now(),
): ProgramResume | null {
  if (payload.length > MAX_REPORT * 4) return null;
  const at = payload.lastIndexOf(':mac=');
  if (at <= 0) return null;
  const signed = payload.slice(0, at);
  const mac = createHash('sha256').update(`${signed}:${token}`).digest('hex');
  if (payload.slice(at + ':mac='.length) !== mac) return null;
  const found = pairs(signed);
  const time = Number(found.get('time'));
  if (!Number.isInteger(time) || Math.abs(now / 1000 - time) > CLOCK_WINDOW_S) return null;
  // What a report needs understood and this terminal does not know: not taken.
  if (found.has('need')) return null;
  if (found.get('clear') === '1') return { argv: null };
  const argv = found.get('argv');
  if (argv === undefined) return null;
  const parts: string[] = [];
  for (const part of argv.split(',')) {
    if (part === '') {
      parts.push('');
      continue;
    }
    const text = words(part);
    if (text === undefined || text === null) return null;
    parts.push(text);
  }
  return parts[0] === '' ? null : { argv: parts };
}
