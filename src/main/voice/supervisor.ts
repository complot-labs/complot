import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  MessageChannelMain,
  type UtilityProcess,
  utilityProcess,
  type WebContents,
} from 'electron';
import type { Logger } from '../../node/log';
import { IPC } from '../../shared/bridge';
import { ENGINE_VERSION, type SpeechDown } from '../../shared/voice';
import speechEntry from '../../voice/index?modulePath';
import {
  type GpuFailure,
  parseGpuFailure,
  readJson,
  statePath,
  voicePaths,
  writeJson,
} from '../../voice/paths';
import { type MainToSpeech, SPEECH_ENV } from '../../voice/protocol';
import { answerOsRequest, isOsRequest } from '../os-requests';

/** Process name of the speech engine, as it appears in `app.getAppMetrics()`. */
export const SPEECH_SERVICE_NAME = 'Complot Speech';

export interface SpeechSupervisorOptions {
  readonly dataDir: string;
  readonly log: Logger;
  /** Lets `COMPLOT_TEST_*` variables through (never in a packaged build). */
  readonly allowTestHooks: boolean;
  /** `transcribe.dll` as a real file (outside the archive), or `null` when not built. */
  readonly engineLibrary: string | null;
  /** The person turned the graphics processor off. */
  readonly gpuOff: () => boolean;
}

/**
 * Starts the speech process when a window first needs it, never at startup,
 * and hands each window a port to it. The process leaves by itself when idle.
 *
 * If it dies after reporting a graphics device, the device is remembered as
 * failed: the next start runs on the processor only, until the person asks to
 * try the graphics processor again.
 */
export class SpeechSupervisor {
  readonly #o: SpeechSupervisorOptions;
  readonly #windows = new Set<WebContents>();
  readonly #waiting = new Set<WebContents>();
  #child: UtilityProcess | undefined;
  #spawned = false;
  #device: { backend: 'cpu' | 'gpu'; device: string } | null = null;
  #cpuOnly = false;
  #stopping = false;

  constructor(options: SpeechSupervisorOptions) {
    this.#o = options;
  }

  get pid(): number | undefined {
    return this.#child?.pid;
  }

  /** Gives a window a port, starting the process if needed. */
  requestPort(contents: WebContents): void {
    if (this.#stopping || contents.isDestroyed()) return;
    if (!this.#windows.has(contents)) {
      this.#windows.add(contents);
      contents.once('destroyed', () => {
        this.#windows.delete(contents);
        this.#waiting.delete(contents);
      });
    }
    if (this.#child !== undefined && this.#spawned) {
      this.#sendPort(this.#child, contents);
      return;
    }
    this.#waiting.add(contents);
    this.#start();
  }

  /** A setting that only applies at start changed: leave once idle. */
  drain(): void {
    this.#child?.postMessage({ type: 'drain' } satisfies MainToSpeech);
  }

  /** The renderer saw the process stop answering. Ends it (the PID is ours). */
  reset(): void {
    const child = this.#child;
    if (child === undefined) return;
    this.#o.log.warn('speech process stopped answering; ending it', { pid: child.pid });
    child.kill();
  }

  async stop(timeoutMs = 2000): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    if (child === undefined) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
      }, timeoutMs);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      child.postMessage({ type: 'shutdown' } satisfies MainToSpeech);
    });
  }

  #gpuFailure(): GpuFailure | null {
    return parseGpuFailure(readJson(statePath(voicePaths(this.#o.dataDir), 'gpuFailure')));
  }

  #start(): void {
    if (this.#child !== undefined) return;
    this.#cpuOnly = this.#o.gpuOff() || this.#gpuFailure() !== null;
    this.#device = null;
    const started = Date.now();
    const child = utilityProcess.fork(speechEntry, [], {
      serviceName: SPEECH_SERVICE_NAME,
      stdio: 'pipe',
      env: this.#environment(),
    });
    this.#child = child;
    this.#spawned = false;
    const { log } = this.#o;
    // Never audio or text: the process prints neither. Engine diagnostics only.
    child.stdout?.on('data', (chunk: Buffer) =>
      log.debug('speech stdout', { text: String(chunk).trim().slice(0, 500) }),
    );
    child.stderr?.on('data', (chunk: Buffer) =>
      log.warn('speech stderr', { text: String(chunk).trim().slice(0, 500) }),
    );
    child.on('spawn', () => {
      if (this.#child !== child) return;
      this.#spawned = true;
      log.info('speech process started', {
        pid: child.pid,
        ms: Date.now() - started,
        cpuOnly: this.#cpuOnly,
      });
      for (const contents of this.#waiting) this.#sendPort(child, contents);
      this.#waiting.clear();
    });
    child.on('message', (message: unknown) => this.#onMessage(child, message));
    child.on('exit', (code) => this.#onExit(child, code));
  }

  #onMessage(child: UtilityProcess, message: unknown): void {
    if (isOsRequest(message)) {
      // The speech process may only read a cloud key back.
      if (message.op !== 'decrypt') {
        child.postMessage({
          type: 'osResult',
          id: message.id,
          ok: false,
          value: null,
          error: 'Not allowed',
        });
        return;
      }
      void answerOsRequest(message).then((result) => {
        if (this.#child === child) child.postMessage(result);
      });
      return;
    }
    const m = message as { type?: unknown; backend?: unknown; device?: unknown } | null;
    if (m?.type === 'device' && (m.backend === 'cpu' || m.backend === 'gpu')) {
      this.#device = {
        backend: m.backend,
        device: typeof m.device === 'string' ? m.device.slice(0, 200) : '',
      };
      this.#o.log.info('speech engine device', this.#device);
    }
  }

  #onExit(child: UtilityProcess, code: number): void {
    if (this.#child !== child) return;
    this.#child = undefined;
    this.#spawned = false;
    const crashed = code !== 0;
    const { log } = this.#o;
    if (crashed) {
      log.error('speech process stopped unexpectedly', { code, device: this.#device });
      if (this.#device?.backend === 'gpu' && !this.#cpuOnly) {
        const failure: GpuFailure = {
          at: Date.now(),
          engine: ENGINE_VERSION,
          reason: `${this.#device.device} (exit code ${code})`,
        };
        try {
          writeJson(statePath(voicePaths(this.#o.dataDir), 'gpuFailure'), failure);
          log.warn('speech engine moves to the processor after a graphics failure');
        } catch (error) {
          log.error('could not record the graphics failure', { error });
        }
      }
    } else {
      log.info('speech process left', { code });
    }
    const down: SpeechDown = { crashed };
    for (const contents of this.#windows) {
      if (!contents.isDestroyed()) contents.send(IPC.voiceDown, down);
    }
    // A window asked while the old process was leaving: start a new one for it.
    if (this.#waiting.size > 0 && !this.#stopping) this.#start();
  }

  #environment(): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
      if (value === undefined) continue;
      if (key.startsWith('COMPLOT_TEST_') && !this.#o.allowTestHooks) continue;
      env[key] = value;
    }
    env.COMPLOT_DATA_DIR = this.#o.dataDir;
    // Overlay and capture tools hook every Vulkan program; the engine needs none of them.
    env.VK_LOADER_LAYERS_DISABLE = '~implicit~';
    if (this.#o.engineLibrary !== null) env.TRANSCRIBE_LIBRARY = this.#o.engineLibrary;
    if (this.#cpuOnly) {
      env[SPEECH_ENV.cpuOnly] = '1';
      // No Vulkan driver at all: a broken one cannot even be opened.
      const none = join(voicePaths(this.#o.dataDir).state, 'no-gpu.json');
      env.VK_DRIVER_FILES = none;
      env.VK_ICD_FILENAMES = none;
    }
    return env;
  }

  #sendPort(child: UtilityProcess, contents: WebContents): void {
    if (contents.isDestroyed()) return;
    const { port1, port2 } = new MessageChannelMain();
    child.postMessage({ type: 'connect' } satisfies MainToSpeech, [port1]);
    contents.postMessage(IPC.voicePort, null, [port2]);
  }
}

/** `transcribe.dll` as the build placed it, outside the archive when packaged. */
export function engineLibrary(mainDir: string): string | null {
  const file = join(
    mainDir,
    '..',
    'node_modules',
    '@transcribe-cpp',
    'win32-x64-cpu-vulkan',
    'transcribe.dll',
  ).replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
  return existsSync(file) ? file : null;
}
