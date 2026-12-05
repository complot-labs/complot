/**
 * The tool's `app-server` as a child process: started hidden and attached
 * (never detached, so its own children inherit the hidden console), spoken to
 * over stdio, and stopped with its whole process tree by the PID this module
 * started. Nothing here ever looks a process up by name.
 */

import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { killProcessTree } from '../lifecycle.ts';
import type { Executable } from './executable.ts';
import { type LineTransport, lineSplitter } from './jsonrpc.ts';
import { maskSecrets } from './sanitize.ts';

export interface ServerProcess {
  readonly pid: number | null;
  readonly transport: LineTransport;
  /** The last lines the tool wrote to stderr, cleaned and bounded, for an error message. */
  stderrTail(): string;
  /** Ends the input, waits for a clean exit, then stops the tree. Idempotent. */
  stop(): Promise<void>;
  /** Stops the tree now, by the PID we started, and waits for the exit. Idempotent. */
  kill(): Promise<void>;
}

export interface StartOptions {
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly log: { warn(message: string, fields?: Record<string, unknown>): void };
  /** Every line in both directions, for recording fixtures. Never set in the product. */
  readonly onWire?: (direction: 'in' | 'out', line: string) => void;
}

const STDERR_LINES = 20;
const GRACE_MS = 3_000;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, 'g');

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

export function startServer(executable: Executable, options: StartOptions): ServerProcess {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  Object.assign(env, executable.env, options.env);

  const child: ChildProcessWithoutNullStreams = spawn(executable.path, [...options.args], {
    cwd: options.cwd,
    env,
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
  const stderr: string[] = [];
  let stopping = false;
  let exited = false;
  let closeReason: string | null | undefined;
  let exitWaiters: (() => void)[] = [];

  const finish = (reason: string | null) => {
    if (closeReason !== undefined) return;
    closeReason = reason;
    for (const listener of closeListeners) listener(reason);
  };

  child.stdout.setEncoding('utf8');
  child.stdout.on(
    'data',
    lineSplitter(
      (line) => {
        tap('in', line);
        for (const listener of lineListeners) listener(line);
      },
      (length) => options.log.warn('codex: dropped an oversized line from the tool', { length }),
    ),
  );

  child.stderr.setEncoding('utf8');
  let stderrPartial = '';
  child.stderr.on('data', (chunk: string) => {
    const lines = (stderrPartial + chunk).split('\n');
    stderrPartial = (lines.pop() ?? '').slice(-2_000);
    for (const raw of lines) {
      const line = maskSecrets(raw.replace(ANSI, '').trim()).slice(0, 500);
      if (line === '') continue;
      stderr.push(line);
      if (stderr.length > STDERR_LINES) stderr.shift();
    }
  });

  child.stdin.on('error', () => {
    // A write after the tool died; the close handler reports it.
  });

  child.on('error', (error) => {
    exited = true;
    finish(error.message);
    for (const waiter of exitWaiters) waiter();
    exitWaiters = [];
  });

  child.on('close', (code, signal) => {
    exited = true;
    const clean = stopping || code === 0;
    finish(clean ? null : `exit code ${code ?? signal ?? 'unknown'}`);
    for (const waiter of exitWaiters) waiter();
    exitWaiters = [];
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

  // Resolves once the process has exited: its tree by PID, then itself by its handle.
  const kill = () => {
    stopping = true;
    killed ??= (async () => {
      if (exited) return;
      await killProcessTree(child);
    })();
    return killed;
  };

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

  return {
    pid: child.pid ?? null,
    transport,
    stderrTail: () => stderr.join('\n'),
    kill,
    stop() {
      if (stopped) return stopped;
      stopping = true;
      stopped = (async () => {
        if (exited) return;
        transport.end();
        if (await waitExit(GRACE_MS)) return;
        await kill();
      })();
      return stopped;
    },
  };
}
