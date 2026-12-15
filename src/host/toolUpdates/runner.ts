/**
 * Runs a tool's own update command in the background: no terminal, no window, nothing to
 * answer. What it prints is kept (its end, plain text) for the card's Details, and the percent
 * it reports itself becomes the card's progress.
 *
 * On Windows a program is started hidden with its output piped: Windows then gives it a console
 * with no window (`windowsHide` with no inherited handle sets `CREATE_NO_WINDOW`), and every
 * console program it starts shares that console, so nothing of the tree shows. A `.cmd` launcher
 * runs through `cmd.exe /d /s /c`, never through PowerShell. Its input is the null device:
 * a question gets an empty answer at once instead of waiting for one. A program that reads the
 * console itself still waits; a line that asks, then silence, ends it as a question.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { toolEnvironment } from '../sessions/drivers/claude/process';
import { killProcessTree } from '../sessions/drivers/lifecycle';
import type { Launch } from './plans';

/** The longest an update may run before it is stopped. */
export const UPDATE_LIMIT_MS = 10 * 60_000;
/** A line that asks something, then nothing for this long: nobody here can answer it. */
export const QUESTION_WAIT_MS = 20_000;
/** What is kept of what it printed: the end, in characters. */
export const OUTPUT_LIMIT = 64 * 1024;
/** After the program exits, what it printed last still has this long to arrive. */
const DRAIN_MS = 250;

export interface RunEnd {
  /** The exit code when it ended by itself; null when it was stopped or never started. */
  readonly code: number | null;
  /**
   * `exit`: it ended by itself. `timeout`, `question`: the app stopped it at its limit or at a
   * question. `stopped`: the app is stopping. `notStarted`: it could not be started.
   */
  readonly how: 'exit' | 'timeout' | 'question' | 'stopped' | 'notStarted';
  /** Why it could not be started. */
  readonly error: string | null;
}

export interface UpdateProcess {
  /** The process the app started (`cmd.exe` for a launcher); null when none started. */
  readonly pid: number | null;
  readonly ended: Promise<RunEnd>;
  /** What it printed so far, its end kept. */
  output(): string;
  /** Stops it with everything it started; resolves once it is gone. */
  stop(): Promise<void>;
  /**
   * An update made of steps (`steps.ts`) whose install failed: true once the old version is back,
   * false when putting it back failed too; null when nothing had to be put back.
   */
  readonly restored?: () => boolean | null;
  /** An update made of steps: what the step that failed printed (its last line is the tool's). */
  readonly failedOutput?: () => string | null;
}

export interface RunOptions {
  readonly limitMs?: number;
  readonly questionMs?: number;
  /** The percent the command reported, each time it changes. */
  readonly onProgress?: (percent: number) => void;
  readonly env?: Readonly<Record<string, string>>;
  readonly cwd?: string;
}

const ESC = String.fromCharCode(27);
/** Colour and cursor codes (CSI) and window titles (OSC): never part of what is shown. */
const CONTROL = new RegExp(
  `${ESC}\\[[0-?]*[ -/]*[@-~]|${ESC}\\][^\\u0007${ESC}]*(?:\\u0007|${ESC}\\\\)`,
  'g',
);

/** Plain text: control codes out, line ends as `\n`, a line rewritten in place kept as it ended. */
export function plainText(raw: string): string {
  return raw
    .replace(CONTROL, '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const parts = line.split('\r').filter((part) => part !== '');
      return parts.length === 0 ? '' : (parts[parts.length - 1] ?? '');
    })
    .join('\n');
}

/** The last percent a piece of output reports (`Downloading… 42%`), or null. */
export function percentIn(text: string): number | null {
  let found: number | null = null;
  for (const match of text.matchAll(/(\d{1,3}(?:\.\d+)?)\s?%/g)) {
    const value = Number(match[1]);
    if (value >= 0 && value <= 100) found = Math.floor(value);
  }
  return found;
}

/** The last line with something on it. */
export function lastLine(text: string): string {
  const lines = text.split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const line = (lines[index] ?? '').trim();
    if (line !== '') return line;
  }
  return '';
}

/**
 * A line that waits for an answer: it ends in a question mark (perhaps with its choices after
 * it), offers yes or no, or asks for a key or a password.
 */
export function asksSomething(line: string): boolean {
  return (
    /\?\s*(?:[([][^)\]]{0,24}[)\]])?\s*:?\s*$/.test(line) ||
    /[([]\s*(?:y|yes|s|si|sí)\s*\/\s*(?:n|no)\s*[)\]]/i.test(line) ||
    /press (?:any key|enter)|presione (?:cualquier tecla|entrar)/i.test(line) ||
    /\b(?:password|contraseña)\s*:\s*$/i.test(line)
  );
}

/**
 * A program named without its folder (`npm.cmd`), found the way Windows finds it on PATH: the
 * first folder that holds it. Never the working folder. A name with its folder is returned as it
 * is; null when no folder on PATH holds it.
 */
export function onPath(
  name: string,
  path: string = process.env.PATH ?? process.env.Path ?? '',
  exists: (file: string) => boolean = existsSync,
): string | null {
  if (/[\\/]/.test(name)) return name;
  for (const raw of path.split(';')) {
    const dir = raw.trim().replace(/^"|"$/g, '');
    if (dir === '') continue;
    const file = join(dir, name);
    if (exists(file)) return file;
  }
  return null;
}

/**
 * How a launch starts on Windows: an executable as it is, with its arguments quoted by Node;
 * a `.cmd` or `.bat` launcher through `cmd.exe`, the whole line quoted once more for `/s`.
 *
 * A launcher named without its folder is looked up on PATH first: `cmd.exe` given a quoted bare
 * name runs it, but tells the script (`%~dp0`) that it lives in the working folder, so npm's
 * own `npm.cmd` looks for npm there and fails (seen on 2026-12-14 with npm 11.9.0: "Cannot find
 * module 'C:\Users\…\node_modules\npm\bin\npm-cli.js'", exit code 1). One that is not on PATH
 * stays bare, and `cmd.exe` says it is not recognised (`classify`: missing).
 */
export function startLine(
  launch: Launch,
  comspec: string = process.env.ComSpec ?? 'cmd.exe',
  find: (name: string) => string | null = (name) => onPath(name),
): { file: string; args: string[]; verbatim: boolean } {
  if (!/\.(cmd|bat)$/i.test(launch.file)) {
    return { file: launch.file, args: [...launch.args], verbatim: false };
  }
  const file = find(launch.file) ?? launch.file;
  for (const part of [file, ...launch.args]) {
    // cmd.exe cannot be handed these safely inside quotes.
    if (/["%\r\n]/.test(part)) throw new Error(`cannot pass ${JSON.stringify(part)} to cmd.exe`);
  }
  const quote = (text: string) => (/^[\w@./:=\\-]+$/.test(text) ? text : `"${text}"`);
  const line = [`"${file}"`, ...launch.args.map(quote)].join(' ');
  return { file: comspec, args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
}

/** The tool's environment: the app's own, without its `COMPLOT_*` switches or another session's marks. */
export function updateEnvironment(
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return toolEnvironment(extra);
}

/**
 * Starts the update. Never throws: a program that cannot start ends at once as `notStarted`,
 * with the reason.
 */
export function startUpdate(launch: Launch, options: RunOptions = {}): UpdateProcess {
  const limitMs = options.limitMs ?? UPDATE_LIMIT_MS;
  const questionMs = options.questionMs ?? QUESTION_WAIT_MS;
  let text = '';
  let pending = '';
  let lastPercent: number | null = null;
  let child: ChildProcess;
  try {
    const env = options.env ?? updateEnvironment();
    // The PATH the update runs with, whatever case its name has in this environment.
    const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH');
    const path = pathKey === undefined ? '' : (env[pathKey] ?? '');
    const line = startLine(launch, undefined, (name) => onPath(name, path));
    child = spawn(line.file, line.args, {
      cwd: options.cwd ?? homedir(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: line.verbatim,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      pid: null,
      ended: Promise.resolve({ code: null, how: 'notStarted', error: message }),
      output: () => '',
      stop: () => Promise.resolve(),
    };
  }

  let stoppedAs: RunEnd['how'] | null = null;
  let limitTimer: ReturnType<typeof setTimeout> | undefined;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  const clear = (): void => {
    clearTimeout(limitTimer);
    clearTimeout(quietTimer);
  };
  const stopAs = (how: RunEnd['how']): Promise<void> => {
    stoppedAs ??= how;
    clear();
    return killProcessTree(child);
  };

  const take = (chunk: Buffer): void => {
    // A line rewritten in place is only known once it ends: keep the unfinished one apart.
    pending += chunk.toString('utf8');
    const cut = Math.max(pending.lastIndexOf('\n'), pending.lastIndexOf('\r'));
    const done = cut >= 0 ? pending.slice(0, cut + 1) : '';
    const percent = percentIn(plainText(pending));
    if (percent !== null && percent !== lastPercent) {
      lastPercent = percent;
      options.onProgress?.(percent);
    }
    if (done !== '') {
      pending = pending.slice(cut + 1);
      text = plainText(text + done);
      if (text.length > OUTPUT_LIMIT) text = text.slice(text.length - OUTPUT_LIMIT);
    }
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      if (asksSomething(lastLine(plainText(`${text}${pending}`)))) void stopAs('question');
    }, questionMs);
  };
  child.stdout?.on('data', take);
  child.stderr?.on('data', take);
  limitTimer = setTimeout(() => void stopAs('timeout'), limitMs);

  const ended = new Promise<RunEnd>((resolve) => {
    let settled = false;
    const settle = (end: RunEnd): void => {
      if (settled) return;
      settled = true;
      clear();
      resolve(end);
    };
    child.once('error', (error) => {
      settle({ code: null, how: 'notStarted', error: error.message });
    });
    child.once('exit', (code) => {
      // What it printed last may still be on its way; a child that kept the pipes open does
      // not hold the end.
      let drained = false;
      const finish = (): void => {
        if (drained) return;
        drained = true;
        if (pending !== '') {
          text = plainText(text + pending);
          pending = '';
        }
        if (text.length > OUTPUT_LIMIT) text = text.slice(text.length - OUTPUT_LIMIT);
        settle(
          stoppedAs === null
            ? { code, how: 'exit', error: null }
            : { code: null, how: stoppedAs, error: null },
        );
      };
      child.once('close', finish);
      setTimeout(finish, DRAIN_MS);
    });
  });

  return {
    pid: child.pid ?? null,
    ended,
    output: () => plainText(text + pending),
    stop: () => stopAs('stopped'),
  };
}
