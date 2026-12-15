import { describe, expect, it } from 'vitest';
import type { Launch, Steps } from './plans';
import type { RunEnd, RunOptions, UpdateProcess } from './runner';
import { startSteps } from './steps';

/** A step the test ends by hand. */
class Step implements UpdateProcess {
  readonly pid = 7;
  readonly ended: Promise<RunEnd>;
  text = '';
  stopped = false;
  #end: (end: RunEnd) => void = () => undefined;
  constructor(
    readonly launch: Launch,
    readonly options: RunOptions,
  ) {
    this.ended = new Promise((resolve) => {
      this.#end = resolve;
    });
  }
  output(): string {
    return this.text;
  }
  async stop(): Promise<void> {
    this.stopped = true;
    this.#end({ code: null, how: 'stopped', error: null });
  }
  exit(code: number, text: string): void {
    this.text = text;
    this.#end({ code, how: 'exit', error: null });
  }
}

const npm = (...args: string[]): Launch => ({ file: 'npm.cmd', args });
const STEPS: Steps = {
  remove: npm('uninstall', '-g', '--prefix', 'C:\\npm', 'old-cli'),
  install: npm('install', '-g', '--prefix', 'C:\\npm', '@maker/cli@2.5.1'),
  restore: npm('install', '-g', '--prefix', 'C:\\npm', '--prefer-offline', 'old-cli@1.19.6'),
};
const flush = async () => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

function started(onProgress?: (percent: number) => void) {
  const steps: Step[] = [];
  const run = startSteps(STEPS, onProgress ? { onProgress } : {}, (launch, options) => {
    const step = new Step(launch, options);
    steps.push(step);
    return step;
  });
  return { run, steps };
}

describe('an update made of steps', () => {
  it('removes the old package, installs the new one, and says each under the line it ran', async () => {
    const { run, steps } = started(() => undefined);
    await flush();
    expect(steps.map((step) => step.launch)).toEqual([STEPS.remove]);
    expect(steps[0]?.options.onProgress).toBeUndefined();
    steps[0]?.exit(0, 'removed 3 packages in 3s\n');
    await flush();
    expect(steps.map((step) => step.launch)).toEqual([STEPS.remove, STEPS.install]);
    expect(steps[1]?.options.onProgress).toBeDefined();
    steps[1]?.exit(0, 'added 3 packages in 14s');
    expect(await run.ended).toEqual({ code: 0, how: 'exit', error: null });
    expect(steps).toHaveLength(2);
    expect(run.output()).toBe(
      "> npm uninstall -g --prefix 'C:\\npm' old-cli\nremoved 3 packages in 3s\n" +
        "> npm install -g --prefix 'C:\\npm' @maker/cli@2.5.1\nadded 3 packages in 14s\n",
    );
  });

  it('installs nothing when the old package could not be removed', async () => {
    const { run, steps } = started();
    await flush();
    steps[0]?.exit(1, 'npm error code EPERM');
    expect(await run.ended).toMatchObject({ code: 1, how: 'exit' });
    expect(steps).toHaveLength(1);
  });

  it('puts the old version back when the new one fails, and ends with the install’s failure', async () => {
    const { run, steps } = started();
    await flush();
    steps[0]?.exit(0, 'removed 3 packages');
    await flush();
    steps[1]?.exit(1, 'npm error code ECONNRESET');
    await flush();
    expect(steps[2]?.launch).toEqual(STEPS.restore);
    steps[2]?.exit(0, 'added 3 packages');
    expect(await run.ended).toMatchObject({ code: 1, how: 'exit' });
    expect(run.restored?.()).toBe(true);
    // The tool's own last line is the failed step's, not the put-back's.
    expect(run.failedOutput?.()).toBe('npm error code ECONNRESET');
    expect(run.output()).toContain('npm error code ECONNRESET');
    expect(run.output()).toContain(
      "> npm install -g --prefix 'C:\\npm' --prefer-offline old-cli@1.19.6",
    );
  });

  it('says when the old version could not be put back either', async () => {
    const { run, steps } = started();
    await flush();
    steps[0]?.exit(0, 'removed 3 packages');
    await flush();
    steps[1]?.exit(1, 'npm error code ECONNRESET');
    await flush();
    steps[2]?.exit(1, 'npm error code ECONNRESET');
    expect(await run.ended).toMatchObject({ code: 1, how: 'exit' });
    expect(run.restored?.()).toBe(false);
  });

  it('has nothing to put back when the move went well or never removed anything', async () => {
    const { run, steps } = started();
    await flush();
    steps[0]?.exit(1, 'npm error code EPERM');
    await run.ended;
    expect(run.restored?.()).toBeNull();
    expect(run.failedOutput?.()).toBe('npm error code EPERM');
  });

  it('stops the running step and starts no other when it is stopped', async () => {
    const { run, steps } = started();
    await flush();
    steps[0]?.exit(0, '');
    await flush();
    expect(run.pid).toBe(7);
    await run.stop();
    expect(steps[1]?.stopped).toBe(true);
    expect(steps).toHaveLength(2);
    expect(await run.ended).toMatchObject({ how: 'stopped' });
  });
});
