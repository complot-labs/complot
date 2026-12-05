import { existsSync, statSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import type { Capabilities, Session, TranscribeModel, VadSession } from 'transcribe-cpp';
import { ENGINE_VERSION, type LocalModelId, type SpeechErrorCode } from '../shared/voice';
import { catalog, type LocalModel, localModel } from './catalog';
import {
  type EngineRecord,
  modelFile,
  statePath,
  type VoicePaths,
  vadFile,
  writeJson,
} from './paths';

/**
 * The speech engine: one model loaded at a time, plus the voice detector.
 * The native library is imported on first use only, so a process that only
 * talks to a cloud service never loads it.
 */

export class SpeechError extends Error {
  readonly code: SpeechErrorCode;
  constructor(code: SpeechErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface LoadedModel {
  readonly entry: LocalModel;
  readonly model: TranscribeModel;
  readonly session: Session;
  /** A detector session of its own; `null` when the detector file is missing. */
  readonly vad: VadSession | null;
  readonly caps: Capabilities;
  readonly backend: 'cpu' | 'gpu';
  readonly device: string;
  readonly loadMs: number;
}

export interface EngineOptions {
  readonly paths: VoicePaths;
  /** Main decided: the graphics processor failed before, or the person turned it off. */
  readonly cpuOnly: boolean;
  /** Called before the first compute on a device, so a crash there can be told apart. */
  readonly onDevice: (backend: 'cpu' | 'gpu', device: string) => void;
}

type Library = typeof import('transcribe-cpp');
let library: Promise<Library> | null = null;

function loadLibrary(): Promise<Library> {
  // The bindings configure the FFI when imported, before any library is loaded:
  // import them first, then the runtime, then (on first use) the engine.
  library ??= import('transcribe-cpp').then(async (tc) => {
    await preloadRuntime();
    return tc;
  });
  return library;
}

/** Shipped next to transcribe.dll by the build (see build-native.ts), in load order. */
const RUNTIME_DLLS = ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll'];
/** Loaded libraries stay referenced for the life of the process. */
const pinned: unknown[] = [];

/**
 * Loads the C runtime shipped with the engine before the engine itself, so
 * Windows binds the engine to these copies and not to an older runtime found
 * first on the search path (an old one crashes the engine on its first lock).
 */
async function preloadRuntime(): Promise<void> {
  const library = process.env.TRANSCRIBE_LIBRARY;
  if (library === undefined || library === '') return;
  const files = RUNTIME_DLLS.map((dll) => join(dirname(library), dll)).filter((file) =>
    existsSync(file),
  );
  if (files.length !== RUNTIME_DLLS.length) return;
  const koffi = (await import('koffi')).default;
  for (const file of files) pinned.push(koffi.load(file));
}

/** Threads for the processor: leave one core to the rest of the computer. */
export function engineThreads(): number {
  return Math.max(1, Math.min(8, availableParallelism() - 1));
}

/** Half a second of silence: the first compute on a device pays its setup here, not in a take. */
const WARMUP_SAMPLES = 8000;

export class Engine {
  readonly #o: EngineOptions;
  #current: { readonly id: LocalModelId; readonly loading: Promise<LoadedModel> } | null = null;
  #loaded: LoadedModel | null = null;

  constructor(options: EngineOptions) {
    this.#o = options;
  }

  get loaded(): LoadedModel | null {
    return this.#loaded;
  }

  /** Loads a model (or returns the one already loaded). */
  load(id: LocalModelId): Promise<LoadedModel> {
    if (this.#current?.id === id) return this.#current.loading;
    this.release();
    const loading = this.#load(id);
    this.#current = { id, loading };
    loading.then(
      (loaded) => {
        if (this.#current?.loading === loading) this.#loaded = loaded;
        else dispose(loaded);
      },
      () => {
        if (this.#current?.loading === loading) this.#current = null;
      },
    );
    return loading;
  }

  release(): void {
    const loaded = this.#loaded;
    this.#current = null;
    this.#loaded = null;
    if (loaded !== null) dispose(loaded);
  }

  async #load(id: LocalModelId): Promise<LoadedModel> {
    const entry = localModel(id);
    const file = modelFile(this.#o.paths, entry);
    if (!hasFile(file, entry.bytes)) {
      throw new SpeechError('model_missing', `${entry.name} is not downloaded`);
    }
    const started = performance.now();
    const tc = await loadLibrary();
    let model: TranscribeModel;
    try {
      model = await tc.TranscribeModel.load(file, { backend: this.#o.cpuOnly ? 'cpu' : 'auto' });
    } catch (error) {
      throw new SpeechError('engine_failed', `The model did not load: ${messageOf(error)}`);
    }
    const backend = model.device.kind === 'cpu' ? 'cpu' : 'gpu';
    const device = model.device.description.trim() || model.device.name;
    this.#o.onDevice(backend, device);
    const record: EngineRecord = { backend, device, engine: ENGINE_VERSION, at: Date.now() };
    try {
      writeJson(statePath(this.#o.paths, 'engine'), record);
    } catch {
      // The record only tunes when to measure again.
    }
    const session = model.createSession({ nThreads: engineThreads() });

    let vad: VadSession | null = null;
    const vadPath = vadFile(this.#o.paths);
    if (hasFile(vadPath, catalog.vad.bytes)) {
      try {
        const vadModel = await tc.TranscribeModel.load(vadPath, { backend: 'cpu' });
        vad = vadModel.createVadSession({ nThreads: 1 });
        detectorModels.set(vad, vadModel);
      } catch {
        vad = null;
      }
    }

    const caps = model.capabilities;
    try {
      await session.run(new Float32Array(WARMUP_SAMPLES), languageOption(entry, caps, null));
    } catch {
      // Silence may legitimately produce nothing; only the warm-up was wanted.
    }
    return {
      entry,
      model,
      session,
      vad,
      caps,
      backend,
      device,
      loadMs: Math.round(performance.now() - started),
    };
  }
}

const detectorModels = new WeakMap<VadSession, TranscribeModel>();

function dispose(loaded: LoadedModel): void {
  try {
    loaded.session.dispose();
    loaded.model.dispose();
    if (loaded.vad !== null) {
      loaded.vad.dispose();
      detectorModels.get(loaded.vad)?.dispose();
    }
  } catch {
    // Disposal is idempotent and best effort.
  }
}

function hasFile(file: string, bytes: number): boolean {
  try {
    return statSync(file).size === bytes;
  } catch {
    return false;
  }
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The language code a model uses for one of the app's codes. */
function engineCode(caps: Capabilities, code: string): string | null {
  const aliases: Readonly<Record<string, string>> = { jv: 'jw', nb: 'no', tl: 'fil' };
  const alias = aliases[code];
  for (const wanted of alias === undefined ? [code] : [code, alias]) {
    if (caps.languages.includes(wanted)) return wanted;
    // Some models name a language with its region ("es-ES"): any region of it will do.
    const regional = caps.languages.find((name) => name.split('-')[0] === wanted);
    if (regional !== undefined) return regional;
  }
  return null;
}

/**
 * Which language to tell the model, from the person's languages (main first):
 * none when it can find the language itself among several, the main one
 * when it must be told or there is only one. A model with a single language
 * is never told.
 */
export function chooseLanguage(
  entry: LocalModel,
  caps: Capabilities,
  spoken: readonly string[],
): string | null {
  if (caps.languages.length <= 1) return null;
  const main = spoken[0];
  if (main === undefined) {
    if (entry.detectsLanguage && caps.supportsLanguageDetect) return null;
    throw new SpeechError('no_language', `${entry.name} needs to know the language you speak`);
  }
  if (spoken.length > 1 && entry.detectsLanguage && caps.supportsLanguageDetect) return null;
  const code = engineCode(caps, main);
  if (code === null) {
    throw new SpeechError('language_unsupported', `${entry.name} does not hear "${main}"`);
  }
  return code;
}

export function languageOption(
  _entry: LocalModel,
  _caps: Capabilities,
  language: string | null,
): { language?: string } {
  return language === null ? {} : { language };
}

/** Throws when the person speaks only languages the model cannot hear. */
export function checkHeard(entry: LocalModel, spoken: readonly string[]): void {
  if (spoken.length === 0) return;
  if (spoken.some((code) => entry.languages.includes(code))) return;
  throw new SpeechError(
    'language_unsupported',
    `${entry.name} does not hear ${spoken.map((code) => `"${code}"`).join(', ')}`,
  );
}
