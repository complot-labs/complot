import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import type { AndroidSdk } from './sdk';
import { parseAdbDevices, sdkEnv } from './sdk';

/**
 * The SDK's own programs, run for the app: the debug bridge (`adb`) and the
 * emulator. Each is handed the SDK's place for itself only; nothing is set on
 * the computer.
 */

export interface RunResult {
  readonly stdout: string;
  readonly code: number | null;
}

export function childEnv(sdk: AndroidSdk): NodeJS.ProcessEnv {
  return { ...process.env, ...sdkEnv(sdk) };
}

/**
 * One bridge command; its output as text, bounded in time. Never throws: the code says. It
 * settles when the command exits, not when its pipes close: a bridge server it starts keeps
 * them open for as long as the server lives.
 */
export function adb(
  sdk: AndroidSdk,
  args: readonly string[],
  timeoutMs = 20_000,
): Promise<RunResult> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let settled = false;
    const finish = (code: number | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout: Buffer.concat(chunks).toString('utf8'), code });
    };
    const child = spawn(sdk.adb, [...args], {
      env: childEnv(sdk),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.once('error', () => finish(1));
    // The last output can follow the exit by a moment.
    child.once('exit', (code) => setTimeout(() => finish(code), 50));
    child.once('close', (code: number | null) => finish(code));
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, timeoutMs);
  });
}

/** The bridge's binary output (`exec-out`), for a still of the screen. */
export function adbBytes(
  sdk: AndroidSdk,
  args: readonly string[],
  timeoutMs = 20_000,
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    execFile(
      sdk.adb,
      [...args],
      {
        env: childEnv(sdk),
        timeout: timeoutMs,
        windowsHide: true,
        encoding: 'buffer',
        maxBuffer: 64 * 1024 * 1024,
      },
      (error, stdout) => resolve(error === null ? stdout : null),
    );
  });
}

export async function listDevices(sdk: AndroidSdk) {
  const result = await adb(sdk, ['devices', '-l'], 15_000);
  return result.code === 0 ? parseAdbDevices(result.stdout) : [];
}

/** Whether something already listens on a local port (the bridge's server on 5037). */
export function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(true));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(false)));
  });
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** An even console port with its odd bridge port free beside it, as the emulator needs. */
export async function freeConsolePort(taken: ReadonlySet<number>): Promise<number> {
  for (let port = 5554; port <= 5680; port += 2) {
    if (taken.has(port)) continue;
    if (!(await listening(port)) && !(await listening(port + 1))) return port;
  }
  throw new Error('No free emulator port between 5554 and 5681');
}

/** Starts an emulator device without a window of its own; the caller watches it boot. */
export function spawnEmulator(
  sdk: AndroidSdk,
  name: string,
  options: { readonly consolePort: number; readonly grpcPort: number; readonly gpu: string },
): ChildProcess {
  if (sdk.emulator === null) throw new Error('This SDK has no emulator');
  return spawn(
    sdk.emulator,
    [
      '-avd',
      name,
      '-port',
      String(options.consolePort),
      '-grpc',
      String(options.grpcPort),
      '-no-window',
      '-no-audio',
      '-no-boot-anim',
      '-gpu',
      options.gpu,
    ],
    { env: childEnv(sdk), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
}
