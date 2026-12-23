import { stat } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';

/**
 * Windows holds the thread that starts a program until the program has been let through, and the
 * first start after it changed (or after the antivirus renewed what it knows) reads the whole
 * file: four seconds for 300 MB on a quiet computer, minutes on a busy one. The host answers the
 * window from one thread, so everything stood still for as long.
 *
 * A large program is therefore started once from a thread of its own and ended at once; the start
 * that counts comes after it, and takes a few milliseconds.
 */

/** Smaller ones are let through in no time. */
const LARGE = 16 * 1024 * 1024;
/** What was let through a moment ago is not asked again. */
const FRESH_MS = 5 * 60_000;

const START_AND_END = `
const { parentPort, workerData } = require('node:worker_threads');
const { spawn } = require('node:child_process');
try {
  const child = spawn(workerData, ['--version'], { windowsHide: true, stdio: 'ignore' });
  child.on('error', () => undefined);
  child.kill();
} catch {}
parentPort.postMessage(null);
`;

export type StartAndEnd = (path: string) => Promise<void>;

const inItsOwnThread: StartAndEnd = (path) =>
  new Promise((resolve) => {
    const worker = new Worker(START_AND_END, { eval: true, workerData: path });
    worker.once('message', () => resolve());
    // The start that counts says what is wrong with the program, if anything is.
    worker.once('error', () => resolve());
    worker.once('exit', () => resolve());
  });

export class FirstStarts {
  readonly #run: StartAndEnd;
  readonly #now: () => number;
  readonly #large: number;
  readonly #passed = new Map<string, { readonly mark: string; readonly at: number }>();
  readonly #passing = new Map<string, Promise<number>>();

  constructor(
    run: StartAndEnd = inItsOwnThread,
    now: () => number = () => Date.now(),
    large: number = LARGE,
  ) {
    this.#run = run;
    this.#now = now;
    this.#large = large;
  }

  /** Settles once the program can be started without waiting, with how long that took (ms). */
  async pass(path: string): Promise<number> {
    let mark: string;
    try {
      const { size, mtimeMs } = await stat(path);
      if (size < this.#large) return 0;
      mark = `${size}:${mtimeMs}`;
    } catch {
      return 0;
    }
    const before = this.#passed.get(path);
    if (before?.mark === mark && this.#now() - before.at < FRESH_MS) return 0;
    const key = `${path}|${mark}`;
    const under = this.#passing.get(key);
    if (under !== undefined) return under;
    const started = this.#now();
    const passing = this.#run(path).then(() => {
      const at = this.#now();
      this.#passing.delete(key);
      this.#passed.set(path, { mark, at });
      return at - started;
    });
    this.#passing.set(key, passing);
    return passing;
  }
}

const starts = new FirstStarts();

/** Before a large program is started from the host's own thread. Never rejects. */
export function letThrough(path: string): Promise<number> {
  return process.platform === 'win32' ? starts.pass(path) : Promise.resolve(0);
}
