/**
 * A tool as a child process: started hidden and attached (never detached, so
 * its own children inherit the hidden console), spoken to over stdio, and
 * stopped with its whole process tree by the PID this module started. Nothing
 * here ever looks a process up by name.
 */

import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { type DriverLife, killProcessTree } from '../lifecycle.ts';
import { type LineTransport, lineSplitter } from './jsonrpc.ts';
import { maskSecrets } from './sanitize.ts';

export interface ProcessSpec {
  readonly path: string;
  readonly args: readonly string[];
  readonly cwd: string;
  /** Merged over the inherited environment. */
  readonly env: Readonly<Record<string, string>>;
}

export interface ToolProcess {
  readonly pid: number | null;
  readonly transport: LineTransport;
  /** The last lines the tool wrote to stderr, cleaned and bounded, for an error message. */
  stderrTail(): string;
  /**
   * Hears each cleaned stderr line from now on (a tool's own log lines, read
   * by its driver). Optional: a stand-in process may have no error stream.
   */
  onStderr?(listener: (line: string) => void): void;
  /** Ends the input, waits a little for a clean exit, then stops the tree. Idempotent. */
  stop(graceMs?: number): Promise<void>;
  /** Stops the tree now. Idempotent. */
  kill(): Promise<void>;
}

/** Starts a tool. Tests replace it with a replayer. */
export type ProcessStarter = (spec: ProcessSpec) => ToolProcess;

export interface StartOptions {
  readonly log: { warn(message: string, fields?: Record<string, unknown>): void };
  /** Every line in both directions, for recording fixtures. Never set in the product. */
  readonly onWire?: (direction: 'in' | 'out', line: string) => void;
  /** Called with each cleaned stderr line. */
  readonly onStderr?: (line: string) => void;
}

const STDERR_LINES = 20;
const GRACE_MS = 2_000;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g');

/** Stops a process and every process it started, by the PID we started. */
export function killTree(pid: number): Promise<void> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already gone.
      }
      resolve();
      return;
    }
    execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => resolve());
  });
}

export function inheritedEnv(extra: Readonly<Record<string, string>>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  return Object.assign(env, extra);
}

/** Cleans one stderr line for display: no escape codes, secrets masked, bounded. */
export function cleanStderr(raw: string): string {
  return maskSecrets(raw.replace(ANSI, '').trim()).slice(0, 500);
}

export function startProcess(spec: ProcessSpec, options: StartOptions): ToolProcess {
  const child: ChildProcessWithoutNullStreams = spawn(spec.path, [...spec.args], {
    cwd: spec.cwd,
    env: inheritedEnv(spec.env),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const tap = (direction: 'in' | 'out', line: string) => {
    try {
      options.onWire?.(direction, line);
    } catch {
      // A recorder must never break the session.
    }
  };
  const lineListeners: ((line: string) => void)[] = [];
  const closeListeners: ((error: string | null) => void)[] = [];
  const stderrListeners: ((line: string) => void)[] = [];
  const stderr: string[] = [];
  let stopping = false;
  let exited = false;
  let closeReason: string | null | undefined;
  let exitWaiters: (() => void)[] = [];

  const finish = (reason: string | null) => {
    if (closeReason !== undefined) return;
    closeReason = reason;
    for (const listener of closeListeners.splice(0)) listener(reason);
  };
  const markExited = () => {
    exited = true;
    for (const waiter of exitWaiters) waiter();
    exitWaiters = [];
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on(
    'data',
    lineSplitter(
      (line) => {
        tap('in', line);
        for (const listener of lineListeners) listener(line);
      },
      (length) => options.log.warn('acp: dropped an oversized line from the tool', { length }),
    ),
  );

  child.stderr.setEncoding('utf8');
  let stderrPartial = '';
  child.stderr.on('data', (chunk: string) => {
    const lines = (stderrPartial + chunk).split('\n');
    stderrPartial = (lines.pop() ?? '').slice(-2_000);
    for (const raw of lines) {
      const line = cleanStderr(raw);
      if (line === '') continue;
      stderr.push(line);
      if (stderr.length > STDERR_LINES) stderr.shift();
      for (const listener of [options.onStderr, ...stderrListeners]) {
        try {
          listener?.(line);
        } catch {
          // A listener must never break the session.
        }
      }
    }
  });

  child.stdin.on('error', () => {
    // A write after the tool died; the close handler reports it.
  });

  child.on('error', (error) => {
    markExited();
    finish(error.message);
  });

  child.on('close', (code, signal) => {
    markExited();
    const clean = stopping || code === 0;
    finish(clean ? null : `exit code ${code ?? signal ?? 'unknown'}`);
  });

  const waitExit = (ms: number) =>
    new Promise<boolean>((resolve) => {
      if (exited) {
        resolve(true);
        return;
      }
      const timer = setTimeout(() => resolve(exited), ms);
      exitWaiters.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });

  let stopped: Promise<void> | null = null;
  let killed: Promise<void> | null = null;

  const transport: LineTransport = {
    write(line) {
      if (exited || child.stdin.destroyed) throw new Error('The tool is not running.');
      tap('out', line);
      child.stdin.write(`${line}\n`);
    },
    onLine(listener) {
      lineListeners.push(listener);
    },
    onClose(listener) {
      if (closeReason !== undefined) listener(closeReason);
      else closeListeners.push(listener);
    },
    end() {
      if (!child.stdin.destroyed) child.stdin.end();
    },
  };

  // Resolves once the process has exited: its tree by PID, then itself by its handle.
  const kill = () => {
    if (killed) return killed;
    stopping = true;
    killed = (async () => {
      if (exited) return;
      await killProcessTree(child);
    })();
    return killed;
  };

  return {
    pid: child.pid ?? null,
    transport,
    stderrTail: () => stderr.join('\n'),
    onStderr: (listener) => {
      stderrListeners.push(listener);
    },
    kill,
    stop(graceMs = GRACE_MS) {
      if (stopped) return stopped;
      stopping = true;
      stopped = (async () => {
        if (exited) return;
        transport.end();
        if (await waitExit(graceMs)) return;
        await kill();
      })();
      return stopped;
    },
  };
}

export interface CommandResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

/**
 * Runs a short command of the tool (version, help, lists) and captures its
 * output. An abort stops its process tree; the promise settles once it is gone.
 */
export type CommandRunner = (
  spec: ProcessSpec,
  timeoutMs: number,
  signal?: AbortSignal,
) => Promise<CommandResult>;

const MAX_CAPTURE = 4 * 1024 * 1024;

export const runCommand: CommandRunner = (spec, timeoutMs, signal) =>
  new Promise((resolve) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(spec.path, [...spec.args], {
        cwd: spec.cwd,
        env: inheritedEnv(spec.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      resolve({
        code: null,
        stdout: '',
        stderr: error instanceof Error ? error.message : String(error),
        timedOut: false,
      });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let done = false;
    child.stdin.end();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < MAX_CAPTURE) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < MAX_CAPTURE) stderr += chunk;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid !== undefined) void killTree(child.pid);
    }, timeoutMs);
    const stop = () => {
      if (child.pid !== undefined) void killTree(child.pid);
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener('abort', stop, { once: true });
    const finish = (code: number | null, error?: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      resolve({ code, stdout, stderr: error ?? stderr, timedOut });
    };
    child.on('error', (error) => finish(null, error.message));
    child.on('close', (code) => finish(code));
  });

/**
 * A starter whose processes the driver's lifeline holds until they close:
 * nothing starts once the driver is disposed, and dispose stops each tree.
 */
export function heldStarter(life: DriverLife, start: ProcessStarter): ProcessStarter {
  return (spec) => {
    life.check();
    const tool = start(spec);
    const release = life.hold({ stop: () => tool.stop(), kill: () => tool.kill() });
    tool.transport.onClose(() => release());
    return tool;
  };
}

/** A runner whose commands are refused once the driver is disposed, and stopped by it. */
export function heldRunner(life: DriverLife, run: CommandRunner): CommandRunner {
  return (spec, timeoutMs, signal) =>
    life.command((own) =>
      run(spec, timeoutMs, signal === undefined ? own : AbortSignal.any([own, signal])),
    );
}
