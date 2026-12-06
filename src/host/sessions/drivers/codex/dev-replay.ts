/**
 * Development builds only: `COMPLOT_TEST_CODEX_REPLAY=<recording.jsonl>` makes the Codex driver
 * play a conversation recorded from the tool (the format of `fixtures/`, see `replay.ts`) in place
 * of starting it, so the built app can show a Codex thread on screen without running Codex.
 *
 * - The shared connection (who is signed in, the models, the plan's use) answers each request with
 *   the recording's answer to the same method, wherever it was recorded.
 * - Every session plays the recording's first session (the connection that starts or resumes a
 *   thread) from its beginning, in order, as the replay tests do.
 * - Nothing is started: the version is the recording's, and the driver writes no titles or
 *   messages (that would run the executable).
 *
 * Main never forwards `COMPLOT_TEST_*` to a packaged build, and the release build compiles the
 * call out (`createCodexDriver`).
 */

import { readFileSync } from 'node:fs';
import type { ServerStarter } from './connection.ts';
import type { CodexDriver, CodexDriverContext } from './index.ts';
import type { LineTransport } from './jsonrpc.ts';
import { type Recorded, replay } from './replay.ts';

const THREAD_METHODS = new Set(['thread/start', 'thread/resume', 'thread/fork']);
/** Reads the driver makes on its own schedule, not in answer to the person. */
const SCHEDULED = new Set(['account/rateLimits/read']);
/** The version the fixtures were recorded with, when the recording does not say. */
const RECORDED_VERSION = '0.172.0';

type Answers = ReadonlyMap<string, Record<string, unknown>>;
type Listener = (line: string) => void;

export function readRecording(file: string): Recorded[] {
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as Recorded);
}

/** The recorded answer to each method, from the first time it was asked. */
function answersOf(recording: readonly Recorded[]): Answers {
  const answers = new Map<string, Record<string, unknown>>();
  for (const entry of recording) {
    const { method, id } = entry.msg;
    if (entry.dir !== 'out' || typeof method !== 'string' || id === undefined) continue;
    if (answers.has(method)) continue;
    const reply = recording.find(
      (other) =>
        other.conn === entry.conn &&
        other.dir === 'in' &&
        other.msg.method === undefined &&
        other.msg.id === id,
    );
    if (reply !== undefined) answers.set(method, reply.msg);
  }
  return answers;
}

/** Sends the recorded reply to `line` to `listeners`, when it is a request with one. */
function answer(
  answers: Answers,
  line: string,
  listeners: readonly Listener[],
  open: () => boolean,
) {
  const message = JSON.parse(line) as Record<string, unknown>;
  if (typeof message.method !== 'string' || message.id === undefined) return false;
  const recorded = answers.get(message.method);
  if (recorded === undefined) return false;
  const reply = JSON.stringify({ ...recorded, id: message.id });
  setImmediate(() => {
    if (open()) for (const listener of listeners) listener(reply);
  });
  return true;
}

/** A connection that answers each request it knows an answer to, and nothing else. */
function answering(answers: Answers): ServerStarter {
  return () => {
    const lines: Listener[] = [];
    const closes: ((error: string | null) => void)[] = [];
    let closed = false;
    const close = (): void => {
      if (closed) return;
      closed = true;
      for (const listener of closes) listener(null);
    };
    const transport: LineTransport = {
      write(line) {
        if (closed) throw new Error('The tool is not running.');
        answer(answers, line, lines, () => !closed);
      },
      onLine: (listener) => void lines.push(listener),
      onClose: (listener) => void closes.push(listener),
      end: () => void setImmediate(close),
    };
    return {
      pid: null,
      transport,
      stderrTail: () => '',
      stop: async () => close(),
      kill: async () => close(),
    };
  };
}

/**
 * The recorded session in order, except the reads the driver makes on its own schedule (the
 * plan's use, read once for every session of the driver): those are answered whenever they come,
 * so a session that does not repeat one is not held up waiting for it.
 */
function session(recording: readonly Recorded[], conn: number, answers: Answers): ServerStarter {
  const own = recording.filter((entry) => entry.conn === conn);
  const scheduled = (entry: Recorded): boolean =>
    entry.dir === 'out' && SCHEDULED.has(String(entry.msg.method));
  const asked = new Set(own.filter(scheduled).map((entry) => entry.msg.id));
  const ordered = own.filter(
    (entry) =>
      !scheduled(entry) &&
      !(entry.dir === 'in' && entry.msg.method === undefined && asked.has(entry.msg.id)),
  );
  return (options) => {
    const server = replay(ordered).starter(options);
    const lines: Listener[] = [];
    let closed = false;
    server.transport.onClose(() => {
      closed = true;
    });
    const transport: LineTransport = {
      write(line) {
        const method = (JSON.parse(line) as { method?: unknown }).method;
        if (SCHEDULED.has(String(method)) && answer(answers, line, lines, () => !closed)) return;
        server.transport.write(line);
      },
      onLine(listener) {
        lines.push(listener);
        server.transport.onLine(listener);
      },
      onClose: (listener) => server.transport.onClose(listener),
      end: () => server.transport.end(),
    };
    return { ...server, transport };
  };
}

/** The context of a driver that plays `file` in place of the installed tool. */
export function replayContext(context: CodexDriverContext, file: string): CodexDriverContext {
  const recording = readRecording(file);
  const answers = answersOf(recording);
  const first = recording.find(
    (entry) => entry.dir === 'out' && THREAD_METHODS.has(String(entry.msg.method)),
  )?.conn;
  if (first === undefined) throw new Error(`${file} records no thread`);
  const shared = answering(answers);
  const sessions = session(recording, first, answers);
  const starter: ServerStarter = (options) =>
    options.cwd === context.cacheDir ? shared(options) : sessions(options);
  const agent = recording.find((entry) => entry.msg.method === undefined && entry.dir === 'in')?.msg
    .result as { userAgent?: unknown } | undefined;
  const version =
    typeof agent?.userAgent === 'string'
      ? (/\/(\d+\.\d+\.\d+)/.exec(agent.userAgent)?.[1] ?? RECORDED_VERSION)
      : RECORDED_VERSION;
  // The person's own settings stay readable (language); only how the tool is reached changes.
  return Object.create(context, {
    // Any file that exists: nothing is ever run from it.
    executableOverride: { value: process.execPath },
    starter: { value: starter },
    readVersion: { value: async () => version },
  }) as CodexDriverContext;
}

/** A driver that plays `file`: it writes nothing itself, which would run the executable. */
export function replayedDriver(
  Driver: typeof CodexDriver,
  context: CodexDriverContext,
  file: string,
): CodexDriver {
  const driver = new Driver(replayContext(context, file));
  Object.defineProperty(driver, 'generate', { value: undefined });
  return driver;
}
