import {
  MessageChannelMain,
  type UtilityProcess,
  utilityProcess,
  type WebContents,
} from 'electron';
import hostEntry from '../host/index?modulePath';
import type { Logger } from '../node/log';
import { fromMainPort } from '../node/port-transport';
import { IPC } from '../shared/bridge';
import type { Contract } from '../shared/contract';
import type { HostToMain, MainToHost } from '../shared/host-control';
import { RpcClient } from '../shared/rpc/client';
import type { PeerInfo } from '../shared/rpc/spec';
import { answerOsRequest, isOsRequest } from './os-requests';

/** Process name of the host, as it appears in `app.getAppMetrics()`. */
export const HOST_SERVICE_NAME = 'Complot Host';

/** Delay before each consecutive restart; the last value repeats. */
const BACKOFF_MS = [250, 1000, 2000, 5000, 10_000, 30_000];
/** A host that lived this long resets the backoff. */
const HEALTHY_AFTER_MS = 60_000;

export interface HostSupervisorOptions {
  readonly dataDir: string;
  readonly log: Logger;
  /** Lets `COMPLOT_TEST_*` variables through to the host (never in a packaged build). */
  readonly allowTestHooks: boolean;
}

/**
 * Starts the host utility process, restarts it with backoff when it dies, and
 * brokers a MessagePort to it for main itself and for every window that asks.
 */
/**
 * The error path of stopping the host at quit: its drivers have their own
 * limit (grace, forced stop, slack: 5 s), the other domains stop at once.
 */
const HOST_STOP_LIMIT_MS = 8_000;

export class HostSupervisor {
  /** Main's own connection to the host. */
  readonly client = new RpcClient<Contract>({ timeoutMs: 5000 });
  readonly #options: HostSupervisorOptions;
  readonly #log: Logger;
  readonly #windows = new Set<WebContents>();
  readonly #spawnListeners = new Set<(child: UtilityProcess) => void>();
  #child: UtilityProcess | undefined;
  #spawned = false;
  #startedAt = 0;
  #failures = 0;
  #restartTimer: ReturnType<typeof setTimeout> | undefined;
  #stopping = false;

  constructor(options: HostSupervisorOptions) {
    this.#options = options;
    this.#log = options.log;
  }

  get pid(): number | undefined {
    return this.#child?.pid;
  }

  start(): void {
    if (this.#stopping || this.#child !== undefined) return;
    const child = utilityProcess.fork(hostEntry, [], {
      serviceName: HOST_SERVICE_NAME,
      stdio: 'pipe',
      env: this.#environment(),
    });
    this.#child = child;
    this.#spawned = false;
    this.#startedAt = Date.now();

    child.stdout?.on('data', (chunk: Buffer) =>
      this.#log.info('host stdout', { text: String(chunk).trim() }),
    );
    child.stderr?.on('data', (chunk: Buffer) =>
      this.#log.warn('host stderr', { text: String(chunk).trim() }),
    );
    child.on('spawn', () => {
      if (this.#child !== child) return;
      this.#spawned = true;
      this.#log.info('host spawned', { pid: child.pid });
      this.client.attach(fromMainPort(this.#connect(child, { id: 'main', kind: 'main' })));
      for (const contents of this.#windows) this.#sendPort(child, contents);
      for (const listener of [...this.#spawnListeners]) listener(child);
    });
    child.on('message', (message: unknown) => {
      const control = message as Partial<HostToMain> | null;
      if (control?.type === 'ready') {
        this.#log.info('host ready', { ms: Date.now() - this.#startedAt });
      } else if (isOsRequest(message)) {
        void answerOsRequest(message).then((result) => {
          if (this.#child === child) child.postMessage(result);
        });
      }
    });
    child.on('exit', (code) => this.#onExit(child, code));
  }

  /**
   * Runs for every host process once it has spawned (again after each restart),
   * to hand it extra ports. Returns the remover.
   */
  onSpawn(listener: (child: UtilityProcess) => void): () => void {
    this.#spawnListeners.add(listener);
    if (this.#child !== undefined && this.#spawned) listener(this.#child);
    return () => this.#spawnListeners.delete(listener);
  }

  /** Gives a window a port now (and again after every host restart). */
  attachWindow(contents: WebContents): void {
    if (!this.#windows.has(contents)) {
      this.#windows.add(contents);
      contents.once('destroyed', () => this.#windows.delete(contents));
    }
    if (this.#child !== undefined && this.#spawned) this.#sendPort(this.#child, contents);
  }

  /**
   * Asks the host to stop cleanly and resolves once it has exited. The host
   * stops its own children first (each driver resolves when its processes
   * are gone, or logs itself as late after its own limit), so the timeout
   * here is the error path: past it the host is killed, and its children
   * may outlive it.
   */
  async stop(timeoutMs = HOST_STOP_LIMIT_MS): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#restartTimer);
    const child = this.#child;
    if (child === undefined) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.#log.error('host did not stop in time; killing it', { ms: timeoutMs });
        child.kill();
      }, timeoutMs);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.postMessage({ type: 'shutdown' } satisfies MainToHost);
    });
  }

  #environment(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined) continue;
      if (key.startsWith('COMPLOT_TEST_') && !this.#options.allowTestHooks) continue;
      env[key] = value;
    }
    env.COMPLOT_DATA_DIR = this.#options.dataDir;
    return env;
  }

  #connect(child: UtilityProcess, peer: PeerInfo): Electron.MessagePortMain {
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage({ type: 'connect', peer } satisfies MainToHost, [port1]);
    return port2;
  }

  #sendPort(child: UtilityProcess, contents: WebContents): void {
    if (contents.isDestroyed()) return;
    const port = this.#connect(child, { id: `window:${contents.id}`, kind: 'window' });
    contents.postMessage(IPC.hostPort, null, [port]);
  }

  #onExit(child: UtilityProcess, code: number): void {
    if (this.#child !== child) return;
    this.#child = undefined;
    this.#spawned = false;
    this.client.detach();
    for (const contents of this.#windows) {
      if (!contents.isDestroyed()) contents.send(IPC.hostDown);
    }
    if (this.#stopping) {
      this.#log.info('host stopped', { code });
      return;
    }
    if (Date.now() - this.#startedAt > HEALTHY_AFTER_MS) this.#failures = 0;
    const delay = BACKOFF_MS[Math.min(this.#failures, BACKOFF_MS.length - 1)] ?? 30_000;
    this.#failures++;
    this.#log.error('host exited unexpectedly; restarting', {
      code,
      delay,
      attempt: this.#failures,
    });
    this.#restartTimer = setTimeout(() => this.start(), delay);
  }
}
