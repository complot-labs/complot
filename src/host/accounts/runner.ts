/**
 * Runs a tool's sign-in command in the background, the way an update runs (`toolUpdates/
 * runner.ts`): the program itself, hidden, its output piped, so Windows gives it a console with
 * no window; a `.cmd` launcher through `cmd.exe /d /s /c`, never PowerShell. Unlike an update,
 * its input is a pipe the person's answers are typed into, and a question does not end it: what
 * it printed is read for the page it named, a code, or the question it waits on, and handed to
 * the app to show. Nothing it prints or is answered is logged.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import type { SignInQuestion } from '../../shared/accounts';
import { killProcessTree } from '../sessions/drivers/lifecycle';
import type { Launch } from '../toolUpdates/plans';
import { lastLine, plainText, startLine } from '../toolUpdates/runner';
import { codeIn, needsTerminal, pageIn, questionIn } from './parse';

/** What is kept of what it printed: the end, in characters. */
export const OUTPUT_LIMIT = 32 * 1024;
/** How long the output must rest before its last line is read as a question. */
export const QUIET_MS = 700;
/**
 * After a choice or a typed answer, how long a tool may print nothing at all before it is taken
 * as one that does not read what is typed to it (it reads a terminal of its own). Not after
 * Enter alone: a tool may then wait on the browser in silence for minutes.
 */
export const DEAF_MS = 20_000;
/** After the program exits, what it printed last still has this long to arrive. */
const DRAIN_MS = 250;

export interface SignInView {
  readonly url: string | null;
  readonly code: string | null;
  readonly question: SignInQuestion | null;
}

export interface SignInEnd {
  readonly code: number | null;
  /**
   * `exit`: it ended by itself. `timeout`: nobody finished in time. `terminal`: it waits on a
   * terminal of its own. `stopped`: cancelled, or the app is stopping. `notStarted`.
   */
  readonly how: 'exit' | 'timeout' | 'terminal' | 'stopped' | 'notStarted';
  readonly error: string | null;
}

export interface SignInProcess {
  readonly pid: number | null;
  readonly ended: Promise<SignInEnd>;
  /** What it printed so far, its end kept, as plain text. */
  output(): string;
  /** Types an answer and Enter (a list's answer already ends in Enter). */
  answer(text: string): void;
  /** Stops it with everything it started; resolves once it is gone. */
  stop(): Promise<void>;
}

export interface SignInRunOptions {
  readonly limitMs: number;
  readonly env: Readonly<Record<string, string>>;
  readonly cwd?: string;
  readonly quietMs?: number;
  readonly deafMs?: number;
  /** What the person should see now, each time it changes. */
  readonly onView: (view: SignInView) => void;
}

function sameView(a: SignInView, b: SignInView): boolean {
  return (
    a.url === b.url &&
    a.code === b.code &&
    JSON.stringify(a.question) === JSON.stringify(b.question)
  );
}

/** Starts the sign-in. Never throws: a program that cannot start ends at once as `notStarted`. */
export function startSignIn(launch: Launch, options: SignInRunOptions): SignInProcess {
  const quietMs = options.quietMs ?? QUIET_MS;
  const deafMs = options.deafMs ?? DEAF_MS;
  let text = '';
  let child: ChildProcess;
  try {
    const line = startLine(launch);
    child = spawn(line.file, line.args, {
      cwd: options.cwd ?? homedir(),
      env: { ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      windowsVerbatimArguments: line.verbatim,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      pid: null,
      ended: Promise.resolve({ code: null, how: 'notStarted', error: message }),
      output: () => '',
      answer: () => undefined,
      stop: () => Promise.resolve(),
    };
  }

  let view: SignInView = { url: null, code: null, question: null };
  let stoppedAs: SignInEnd['how'] | null = null;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  /** The output rested once: the tool is waiting on something, even with nothing to show. */
  let rested = false;
  /**
   * The last question answered in a field: a tool that refuses the answer says why on its error
   * stream and reads the next line without asking again (Claude Code after a code it does not
   * take), so what it says there comes back with the field. What it prints on its output (a
   * success, on its way out) does not. `from`: how much it had printed when answered (the
   * answer is not echoed, so what it says next may share the line its question was on).
   */
  let field: { question: SignInQuestion; refused: boolean; from: number } | null = null;
  let deafTimer: ReturnType<typeof setTimeout> | undefined;
  const limitTimer = setTimeout(() => void stopAs('timeout'), options.limitMs);

  const clear = (): void => {
    clearTimeout(limitTimer);
    clearTimeout(quietTimer);
    clearTimeout(deafTimer);
  };
  const stopAs = (how: SignInEnd['how']): Promise<void> => {
    stoppedAs ??= how;
    clear();
    return killProcessTree(child);
  };
  const show = (next: SignInView): void => {
    if (sameView(view, next)) return;
    view = next;
    options.onView(view);
  };

  const take = (chunk: Buffer, fromErr = false): void => {
    clearTimeout(deafTimer);
    if (field !== null) field.refused = fromErr;
    text = plainText(text + chunk.toString('utf8'));
    if (text.length > OUTPUT_LIMIT) text = text.slice(text.length - OUTPUT_LIMIT);
    if (needsTerminal(text)) {
      void stopAs('terminal');
      return;
    }
    // The page and the code show at once; a question only once the output rests on it.
    show({ url: pageIn(text) ?? view.url, code: codeIn(text) ?? view.code, question: null });
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => {
      let question = questionIn(text);
      if (question === null && field?.refused === true) {
        const said = lastLine(text.slice(field.from));
        question = { ...field.question, text: said === '' ? field.question.text : said };
      }
      const next = { ...view, question };
      if (rested) {
        show(next);
        return;
      }
      // The first rest is told even when it shows nothing new: the tool started, and waits.
      rested = true;
      view = next;
      options.onView(view);
    }, quietMs);
  };
  child.stdout?.on('data', (chunk: Buffer) => take(chunk));
  child.stderr?.on('data', (chunk: Buffer) => take(chunk, true));
  // A pipe the tool closed before an answer was typed is not an error of the sign-in.
  child.stdin?.on('error', () => undefined);

  const ended = new Promise<SignInEnd>((resolve) => {
    let settled = false;
    const settle = (end: SignInEnd): void => {
      if (settled) return;
      settled = true;
      clear();
      resolve(end);
    };
    child.once('error', (error) => settle({ code: null, how: 'notStarted', error: error.message }));
    child.once('exit', (code) => {
      let drained = false;
      const finish = (): void => {
        if (drained) return;
        drained = true;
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
    output: () => text,
    answer: (answer) => {
      if (child.stdin === null || child.stdin.destroyed) return;
      const line = answer.endsWith('\r') ? answer : `${answer}\n`;
      const onlyEnter = view.question?.enter === true;
      const asked = view.question;
      if (asked !== null && asked.choices.length === 0 && !asked.enter) {
        field = { question: asked, refused: false, from: text.length };
      }
      child.stdin.write(line);
      // Answered: the question is gone until the tool asks again.
      show({ ...view, question: null });
      clearTimeout(deafTimer);
      if (!onlyEnter) deafTimer = setTimeout(() => void stopAs('terminal'), deafMs);
    },
    stop: () => stopAs('stopped'),
  };
}
