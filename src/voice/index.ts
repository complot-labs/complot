import {
  type FromSpeech,
  type KeepLoaded,
  keepLoadedMinutes,
  type LocalModelId,
  type SpeechErrorCode,
  type ToSpeech,
} from '../shared/voice';
import { measure, recordSpeed } from './bench';
import { localModel } from './catalog';
import { checkHeard, Engine, messageOf, SpeechError } from './engine';
import { voicePaths } from './paths';
import { type MainToSpeech, parseToSpeech, SPEECH_ENV, type SpeechToMain } from './protocol';
import { LocalTake, type TakeResult } from './take';

/**
 * The speech process ("Complot Speech"): an Electron utility process main
 * starts on demand. It owns the native engine, so a crash in it never
 * touches running agents. Windows reach it over a MessagePort main hands
 * over; audio arrives there and text leaves there. When it has been idle
 * for as long as the person allows, it exits, and memory goes with it.
 *
 * Nothing here logs audio or text.
 */

interface PortEvent {
  readonly data: unknown;
  readonly ports: readonly WindowPort[];
}

interface WindowPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: { data: unknown }) => void): unknown;
  on(event: 'close', listener: () => void): unknown;
  start(): void;
  close(): void;
}

interface ParentPort {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (event: PortEvent) => void): unknown;
}

const parent = (process as unknown as { parentPort: ParentPort }).parentPort;
const dataDir = process.env.COMPLOT_DATA_DIR ?? '';
const paths = voicePaths(dataDir);
const toMain = (message: SpeechToMain): void => parent.postMessage(message);

const engine = new Engine({
  paths,
  cpuOnly: process.env[SPEECH_ENV.cpuOnly] === '1',
  onDevice: (backend, device) => toMain({ type: 'device', backend, device }),
});

interface Running {
  readonly id: string;
  readonly port: WindowPort;
  readonly finish: () => Promise<TakeResult>;
  readonly push: (pcm: Int16Array) => void;
  readonly cancel: () => void;
}

let running: Running | null = null;
let benches = 0;
/** A take waits for a measurement in progress: the engine runs one compute at a time. */
let benchDone: Promise<void> = Promise.resolve();
let keep: KeepLoaded = '15';
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let draining = false;

function send(port: WindowPort, message: FromSpeech): void {
  try {
    port.postMessage(message);
  } catch {
    // The window went away; its take is cancelled when the port closes.
  }
}

function fail(port: WindowPort, take: string | null, error: unknown): void {
  const code: SpeechErrorCode = error instanceof SpeechError ? error.code : 'engine_failed';
  send(port, { type: 'failed', take, code, message: messageOf(error) });
}

function busy(): boolean {
  return running !== null || benches > 0;
}

function exitNow(): void {
  engine.release();
  process.exit(0);
}

/** After each use: unload (by exiting) once idle for as long as the person allows. */
function scheduleIdle(): void {
  clearTimeout(idleTimer);
  if (busy()) return;
  if (draining) {
    exitNow();
    return;
  }
  const minutes = keepLoadedMinutes(keep);
  if (minutes === null) return;
  if (minutes === 0) {
    exitNow();
    return;
  }
  idleTimer = setTimeout(() => {
    if (!busy()) exitNow();
  }, minutes * 60_000);
}

function activity(policy: KeepLoaded): void {
  keep = policy;
  clearTimeout(idleTimer);
}

// ------------------------------------------------------------------- takes

function startLocal(
  port: WindowPort,
  take: string,
  modelId: LocalModelId,
  spoken: readonly string[],
): Running {
  const entry = localModel(modelId);
  checkHeard(entry, spoken);
  const fresh = engine.loaded?.entry.id !== modelId;
  if (fresh) send(port, { type: 'loading', modelId });
  const loading = benchDone.then(() => engine.load(modelId));
  if (fresh) {
    loading.then(
      (loaded) =>
        send(port, {
          type: 'loaded',
          modelId,
          backend: loaded.backend,
          device: loaded.device,
          ms: loaded.loadMs,
        }),
      () => undefined,
    );
  }
  const local = new LocalTake(loading, spoken, {
    partial: (committed, tentative) => send(port, { type: 'partial', take, committed, tentative }),
  });
  return {
    id: take,
    port,
    push: (pcm) => local.push(pcm),
    finish: () => local.finish(),
    cancel: () => local.cancel(),
  };
}

async function stopTake(current: Running): Promise<void> {
  try {
    const result = await current.finish();
    if (running === current) {
      send(current.port, {
        type: 'final',
        take: current.id,
        text: result.text,
        audioSeconds: Math.round(result.audioSeconds * 10) / 10,
        decodeMs: result.decodeMs,
      });
    }
  } catch (error) {
    if (running === current) fail(current.port, current.id, error);
  } finally {
    if (running === current) running = null;
    scheduleIdle();
  }
}

async function bench(port: WindowPort, id: string, modelId: LocalModelId): Promise<void> {
  if (running !== null || benches > 0) {
    send(port, { type: 'bench', id, modelId, secondsPer30: null, error: 'busy' });
    return;
  }
  benches++;
  const { promise, resolve } = Promise.withResolvers<void>();
  benchDone = promise;
  try {
    const loaded = await engine.load(modelId);
    const secondsPer30 = await measure(loaded);
    recordSpeed(paths, modelId, loaded, secondsPer30);
    send(port, { type: 'bench', id, modelId, secondsPer30, error: null });
  } catch (error) {
    send(port, { type: 'bench', id, modelId, secondsPer30: null, error: messageOf(error) });
  } finally {
    benches--;
    resolve();
    scheduleIdle();
  }
}

function handle(port: WindowPort, message: ToSpeech): void {
  switch (message.type) {
    case 'start': {
      activity(message.keepLoaded);
      running?.cancel();
      running = null;
      try {
        running = startLocal(port, message.take, message.engine.modelId, message.languages);
      } catch (error) {
        fail(port, message.take, error);
        scheduleIdle();
      }
      return;
    }
    case 'audio':
      if (running?.id === message.take) running.push(new Int16Array(message.pcm));
      return;
    case 'stop':
      if (running?.id === message.take) void stopTake(running);
      return;
    case 'cancel':
      if (running?.id === message.take) {
        running.cancel();
        running = null;
        scheduleIdle();
      }
      return;
    case 'bench':
      activity(message.keepLoaded);
      void bench(port, message.id, message.modelId);
      return;
    case 'release':
      if (!busy()) exitNow();
      return;
  }
}

function connect(port: WindowPort): void {
  port.on('message', (event) => {
    const message = parseToSpeech(event.data);
    if (message !== null) handle(port, message);
  });
  port.on('close', () => {
    if (running?.port === port) {
      running.cancel();
      running = null;
      scheduleIdle();
    }
  });
  port.start();
}

parent.on('message', (event) => {
  const message = event.data as Partial<MainToSpeech> | null;
  if (message?.type === 'connect') {
    const port = event.ports[0];
    if (port !== undefined) connect(port);
  } else if (message?.type === 'drain') {
    draining = true;
    if (!busy()) exitNow();
  } else if (message?.type === 'shutdown') {
    exitNow();
  }
});

// A process started for nothing does not stay: with no take within a minute, it leaves.
idleTimer = setTimeout(() => {
  if (!busy()) exitNow();
}, 60_000);
