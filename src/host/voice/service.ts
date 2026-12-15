import { readdirSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Logger } from '../../node/log';
import {
  ENGINE_VERSION,
  type InstallState,
  VOICE_MODEL,
  type VoiceDomain,
  type VoiceState,
} from '../../shared/voice';
import { catalog, type LocalModel, localModel } from '../../voice/catalog';
import {
  modelFile,
  parseEngine,
  parseGpuFailure,
  parseSpeeds,
  readJson,
  statePath,
  type VoicePaths,
  vadFile,
} from '../../voice/paths';
import {
  Cancelled,
  type DownloadDeps,
  DownloadError,
  download,
  isVerified,
  type PinnedDownload,
} from './downloads';

type Events = VoiceDomain['events'];

export interface VoiceServiceOptions {
  readonly paths: VoicePaths;
  readonly log: Logger;
  readonly settings: {
    gpu(): 'auto' | 'off';
  };
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly downloads?: DownloadDeps;
}

interface Active {
  readonly controller: AbortController;
  state: InstallState;
}

/** The folders of the models this app offered before it kept one. */
const RETIRED_MODELS: ReadonlySet<string> = new Set([
  'canary-1b-v2',
  'nemotron-3.5-streaming',
  'parakeet-unified-en',
  'whisper-large-v3-turbo',
  'canary-180m-flash',
]);

/**
 * The host side of voice: whether the one model is on this computer, and
 * fetching it the first time dictation needs it. It never touches audio.
 */
export class VoiceService {
  readonly #o: VoiceServiceOptions;
  readonly #model: LocalModel = localModel(VOICE_MODEL);
  #active: Active | null = null;
  #failed: InstallState | null = null;
  #tidied = false;

  constructor(options: VoiceServiceOptions) {
    this.#o = options;
  }

  // ------------------------------------------------------------------ state

  async state(): Promise<VoiceState> {
    const { paths } = this.#o;
    const model = this.#model;
    const speeds = parseSpeeds(readJson(statePath(paths, 'speed')));
    const engine = parseEngine(readJson(statePath(paths, 'engine')));
    const gpuFailure = parseGpuFailure(readJson(statePath(paths, 'gpuFailure')));
    const cpuOnly = this.#o.settings.gpu() === 'off' || gpuFailure !== null;
    const expected = cpuOnly ? 'cpu' : (engine?.backend ?? null);
    const record = speeds[model.id];
    const fresh =
      record !== undefined &&
      record.engine === ENGINE_VERSION &&
      (expected === null || record.backend === expected);
    const install = await this.#install();
    return {
      model: {
        id: model.id,
        name: model.name,
        bytes: model.bytes,
        install,
        needsMeasure: install.kind === 'installed' && !fresh,
      },
      gpuFailure: gpuFailure === null ? null : { at: gpuFailure.at, reason: gpuFailure.reason },
      engine: engine === null ? null : { backend: engine.backend, device: engine.device },
    };
  }

  /** The model's install state; a model that is not here starts downloading. */
  async prepare(): Promise<InstallState> {
    this.#tidy();
    const install = await this.#install();
    if (install.kind !== 'absent' && install.kind !== 'failed') return install;
    return this.#download().state;
  }

  async #install(): Promise<InstallState> {
    if (this.#active !== null) return this.#active.state;
    if (await isVerified(this.#pinned())) return { kind: 'installed' };
    return this.#failed ?? { kind: 'absent' };
  }

  #pinned(): PinnedDownload {
    const model = this.#model;
    return {
      url: model.url,
      bytes: model.bytes,
      sha256: model.sha256,
      dest: modelFile(this.#o.paths, model),
    };
  }

  #vadPinned(): PinnedDownload {
    const { vad } = catalog;
    return { url: vad.url, bytes: vad.bytes, sha256: vad.sha256, dest: vadFile(this.#o.paths) };
  }

  /**
   * Models the app no longer offers, and keys for services it no longer
   * calls, are deleted once: they only took space. The models go by name
   * ({@link RETIRED_MODELS}), so nothing else in the folder is ever touched.
   */
  #tidy(): void {
    if (this.#tidied) return;
    this.#tidied = true;
    const { paths, log } = this.#o;
    void (async () => {
      const folders = await readdir(paths.models).catch(() => [] as string[]);
      // Only the folders this app made for those models: never anything else found there.
      const gone = folders.filter((name) => RETIRED_MODELS.has(name));
      for (const name of gone) {
        await rm(join(paths.models, name), { recursive: true, force: true }).catch(() => undefined);
      }
      await rm(join(paths.state, 'keys'), { recursive: true, force: true }).catch(() => undefined);
      if (gone.length > 0) {
        log.info('speech models no longer offered removed', { count: gone.length });
      }
    })();
  }

  // -------------------------------------------------------------- downloads

  #download(): Active {
    if (this.#active !== null) return this.#active;
    const model = this.#model;
    const active: Active = {
      controller: new AbortController(),
      state: { kind: 'downloading', received: 0, total: model.bytes, waitSeconds: null },
    };
    this.#active = active;
    this.#failed = null;
    void this.#run(model, active);
    return active;
  }

  async #run(model: LocalModel, active: Active): Promise<void> {
    const { log } = this.#o;
    const set = (state: InstallState): void => {
      active.state = state;
      this.#o.emit('progress', { modelId: model.id, install: state });
    };
    const vad = this.#vadPinned();
    const vadMissing = !(await isVerified(vad).catch(() => false));
    const total = model.bytes + (vadMissing ? vad.bytes : 0);
    const deps: DownloadDeps = {
      candidates: (pinned) => this.#candidates(pinned),
      ...this.#o.downloads,
    };
    let base = 0;
    const progress = (received: number, waitSeconds: number | null): void =>
      set({ kind: 'downloading', received: base + received, total, waitSeconds });
    const verifying = (): void => set({ kind: 'verifying' });
    log.info('speech model download started', { model: model.id });
    try {
      set({ kind: 'downloading', received: 0, total, waitSeconds: null });
      if (vadMissing) {
        await download(vad, active.controller.signal, progress, verifying, deps);
        base = vad.bytes;
      }
      await download(this.#pinned(), active.controller.signal, progress, verifying, deps);
      this.#active = null;
      log.info('speech model installed', { model: model.id });
      this.#o.emit('progress', { modelId: model.id, install: { kind: 'installed' } });
    } catch (error) {
      this.#active = null;
      if (error instanceof Cancelled) {
        log.info('speech model download cancelled', { model: model.id });
        this.#o.emit('progress', { modelId: model.id, install: { kind: 'absent' } });
        return;
      }
      const failed: InstallState =
        error instanceof DownloadError
          ? { kind: 'failed', code: error.code, message: error.message }
          : {
              kind: 'failed',
              code: 'io',
              message: error instanceof Error ? error.message : 'Failed',
            };
      log.warn('speech model download failed', {
        model: model.id,
        code: failed.kind === 'failed' ? failed.code : null,
      });
      this.#failed = failed;
      this.#o.emit('progress', { modelId: model.id, install: failed });
    }
    this.#o.emit('changed', { reason: 'install' });
  }

  /** The same file in this app's other data folder (a development build and a release share models). */
  #candidates(pinned: PinnedDownload): string[] {
    const models = this.#o.paths.models;
    const owner = dirname(models);
    const name = basename(owner);
    const stem = name.replace(/-dev$/, '');
    const relative = pinned.dest.slice(models.length);
    const out: string[] = [];
    let siblings: string[];
    try {
      siblings = readdirSync(dirname(owner));
    } catch {
      return out;
    }
    for (const sibling of [stem, `${stem}-dev`]) {
      if (sibling === name || !siblings.includes(sibling)) continue;
      out.push(join(dirname(owner), sibling, basename(models)) + relative);
    }
    return out;
  }

  // -------------------------------------------------------------------- gpu

  async retryGpu(): Promise<void> {
    await rm(statePath(this.#o.paths, 'gpuFailure'), { force: true });
    this.#o.emit('changed', { reason: 'gpu' });
  }

  shutdown(): void {
    this.#active?.controller.abort();
  }
}
