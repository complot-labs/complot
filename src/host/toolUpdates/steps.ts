/**
 * An update made of steps (`Launch.steps`): an npm install moved to the package of the tool's next
 * major, in its own prefix. The old package goes out, the new one comes in, and when the new one
 * fails the old one is put back at the version that was installed, so a failed step never leaves
 * the person without the tool unless putting it back fails too (the output then says each step).
 *
 * Each step runs like any update command (`runner.ts`): the same limit, the same question watch,
 * the same output. The update's output is every step's, each under the line it ran.
 */
import type { Launch, Steps } from './plans';
import { commandLine, typedCommand } from './plans';
import {
  OUTPUT_LIMIT,
  type RunEnd,
  type RunOptions,
  startUpdate,
  type UpdateProcess,
} from './runner';

export type Starter = (launch: Launch, options: RunOptions) => UpdateProcess;

function succeeded(end: RunEnd): boolean {
  return end.how === 'exit' && end.code === 0;
}

/** Runs the steps one after another; stopping it stops the running step and starts no other. */
export function startSteps(
  steps: Steps,
  options: RunOptions = {},
  start: Starter = startUpdate,
): UpdateProcess {
  const { onProgress, ...quiet } = options;
  let current: UpdateProcess | null = null;
  let stopped = false;
  let done = '';
  let restored: boolean | null = null;
  let failed: string | null = null;
  const said = (): string => {
    const text = `${done}${current === null ? '' : current.output()}`;
    return text.length > OUTPUT_LIMIT ? text.slice(-OUTPUT_LIMIT) : text;
  };
  const run = async (launch: Launch, progress: boolean): Promise<RunEnd> => {
    if (stopped) return { code: null, how: 'stopped', error: null };
    done = `${done}> ${typedCommand(commandLine(launch))}\n`;
    const process = start(
      launch,
      progress && onProgress !== undefined ? { ...quiet, onProgress } : quiet,
    );
    current = process;
    const end = await process.ended;
    const output = process.output();
    if (!succeeded(end) && failed === null) failed = output;
    done = `${done}${output}${output === '' || output.endsWith('\n') ? '' : '\n'}`;
    current = null;
    return end;
  };
  const ended = (async (): Promise<RunEnd> => {
    const removed = await run(steps.remove, false);
    if (!succeeded(removed)) return removed;
    const installed = await run(steps.install, true);
    if (succeeded(installed)) return installed;
    restored = succeeded(await run(steps.restore, false));
    return installed;
  })();
  return {
    get pid() {
      return current?.pid ?? null;
    },
    ended,
    output: said,
    restored: () => restored,
    failedOutput: () => failed,
    stop: async () => {
      stopped = true;
      await current?.stop();
      await ended;
    },
  };
}
