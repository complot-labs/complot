import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Logger } from '../../node/log';
import { RpcError } from '../../shared/rpc/errors';
import {
  type CloudModelView,
  type CloudProvider,
  ENGINE_VERSION,
  type InstallState,
  type LocalModelId,
  type LocalModelView,
  languageRates,
  rateAccuracy,
  recommendModel,
  speedBars,
  type VoiceDomain,
  type VoiceState,
} from '../../shared/voice';
import { catalog, type LocalModel, localModel } from '../../voice/catalog';
import {
  keyFile,
  modelFile,
  modelFolder,
  parseEngine,
  parseGpuFailure,
  parseSpeeds,
  readJson,
  statePath,
  type VoicePaths,
  vadFile,
} from '../../voice/paths';
import type { OsBridge } from '../git/os-bridge';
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
    languages(): readonly string[];
    model(): string;
    gpu(): 'auto' | 'off';
    clearModel(): void;
  };
  readonly emit: <E extends keyof Events & string>(event: E, payload: Events[E]) => void;
  readonly secrets: OsBridge | null;
  readonly downloads?: DownloadDeps;
}

interface Active {
  readonly controller: AbortController;
  state: InstallState;
}

const KEY_LENGTH = 512;

/**
 * The host side of voice: what is installed, what each model is worth for the
 * person's languages, downloads, and cloud keys. It never touches audio.
 */
export class VoiceService {
  readonly #o: VoiceServiceOptions;
  readonly #active = new Map<LocalModelId, Active>();
  readonly #failed = new Map<LocalModelId, InstallState>();

  constructor(options: VoiceServiceOptions) {
    this.#o = options;
  }

  // ------------------------------------------------------------------ state

  async state(): Promise<VoiceState> {
    const { paths } = this.#o;
    const spoken = this.#o.settings.languages();
    const selected = this.#o.settings.model();
    const speeds = parseSpeeds(readJson(statePath(paths, 'speed')));
    const engine = parseEngine(readJson(statePath(paths, 'engine')));
    const gpuFailure = parseGpuFailure(readJson(statePath(paths, 'gpuFailure')));
    const cpuOnly = this.#o.settings.gpu() === 'off' || gpuFailure !== null;
    const expected = cpuOnly ? 'cpu' : (engine?.backend ?? null);
    const reference = expected === 'gpu' ? 'gpu' : 'cpu';

    const local: LocalModelView[] = [];
    for (const model of catalog.local) {
      const install = await this.#install(model);
      const record = speeds[model.id];
      const fresh =
        record !== undefined &&
        record.engine === ENGINE_VERSION &&
        (expected === null || record.backend === expected);
      const secondsPer30 = fresh ? record.secondsPer30 : model.secondsPer30s[reference];
      local.push({
        id: model.id,
        name: model.name,
        bytes: model.bytes,
        license: model.license,
        languages: model.languages,
        streams: model.streams,
        detectsLanguage: model.detectsLanguage,
        accuracy: rateAccuracy(model, spoken),
        rates: languageRates(model, spoken),
        speed: {
          secondsPer30,
          bars: speedBars(secondsPer30),
          source: fresh ? 'this-pc' : 'reference',
          backend: fresh ? record.backend : reference,
          memoryMB: fresh ? record.memoryMB : null,
        },
        referenceSecondsPer30: model.secondsPer30s[reference],
        recommended: false,
        install,
        selected: selected === model.id,
        needsMeasure: install.kind === 'installed' && !fresh,
      });
    }
    const recommended = recommendModel(
      local.map((view) => ({
        id: view.id,
        languages: view.languages,
        wordErrorRate: localModel(view.id).wordErrorRate,
        secondsPer30: view.speed.secondsPer30,
      })),
      spoken,
    );

    const cloud: CloudModelView[] = catalog.cloud.map((model) => ({
      id: model.id,
      provider: model.provider,
      name: model.name,
      languages: model.languages,
      accuracy: rateAccuracy(model, spoken),
      rates: languageRates(model, spoken),
      figuresFromLocalRun: model.figuresFrom !== null,
      hasKey: existsSync(keyFile(paths, model.provider)),
      selected: selected === model.id,
    }));

    const languages = new Set<string>();
    for (const model of catalog.local) for (const code of model.languages) languages.add(code);
    for (const model of catalog.cloud)
      for (const code of model.languages ?? []) languages.add(code);

    return {
      local: local.map((view) => ({ ...view, recommended: view.id === recommended })),
      cloud,
      languages: [...languages].sort(),
      benchmark: {
        testSet: catalog.benchmark.testSet,
        referenceCpu: catalog.benchmark.referenceCpu,
      },
      gpuFailure: gpuFailure === null ? null : { at: gpuFailure.at, reason: gpuFailure.reason },
      engine: engine === null ? null : { backend: engine.backend, device: engine.device },
      modelsFolder: paths.models,
    };
  }

  async #install(model: LocalModel): Promise<InstallState> {
    const active = this.#active.get(model.id);
    if (active !== undefined) return active.state;
    if (await isVerified(this.#pinned(model))) return { kind: 'installed' };
    return this.#failed.get(model.id) ?? { kind: 'absent' };
  }

  #pinned(model: LocalModel): PinnedDownload {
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

  // -------------------------------------------------------------- downloads

  download(id: LocalModelId): void {
    if (this.#active.has(id)) return;
    const model = localModel(id);
    const controller = new AbortController();
    const active: Active = {
      controller,
      state: { kind: 'downloading', received: 0, total: model.bytes, waitSeconds: null },
    };
    this.#active.set(id, active);
    this.#failed.delete(id);
    void this.#run(model, active);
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
      await download(this.#pinned(model), active.controller.signal, progress, verifying, deps);
      this.#active.delete(model.id);
      log.info('speech model installed', { model: model.id });
      this.#o.emit('progress', { modelId: model.id, install: { kind: 'installed' } });
    } catch (error) {
      this.#active.delete(model.id);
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
      this.#failed.set(model.id, failed);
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

  async cancelDownload(id: LocalModelId): Promise<void> {
    const active = this.#active.get(id);
    if (active === undefined) return;
    active.controller.abort();
    const partial = `${modelFile(this.#o.paths, localModel(id))}.partial`;
    // The cancelled download stops writing before its file goes.
    for (let i = 0; i < 50 && this.#active.has(id); i++) await delay(20);
    await rm(partial, { force: true }).catch(() => undefined);
  }

  async remove(id: LocalModelId): Promise<{ freedBytes: number }> {
    await this.cancelDownload(id);
    this.#failed.delete(id);
    let freed = await folderSize(modelFolder(this.#o.paths, id));
    await rm(modelFolder(this.#o.paths, id), { recursive: true, force: true });
    if (this.#o.settings.model() === id) this.#o.settings.clearModel();

    // The voice detector goes with the last model that needed it.
    const others = await Promise.all(
      catalog.local
        .filter((model) => model.id !== id)
        .map(
          async (model) => this.#active.has(model.id) || (await isVerified(this.#pinned(model))),
        ),
    );
    if (!others.some(Boolean)) {
      const vadFolder = dirname(vadFile(this.#o.paths));
      freed += await folderSize(vadFolder);
      await rm(vadFolder, { recursive: true, force: true });
    }
    this.#o.log.info('speech model removed', { model: id, freedBytes: freed });
    this.#o.emit('changed', { reason: 'install' });
    return { freedBytes: freed };
  }

  // ------------------------------------------------------------------- keys

  async setKey(provider: CloudProvider, key: string | null): Promise<void> {
    const file = keyFile(this.#o.paths, provider);
    if (key === null) {
      await rm(file, { force: true });
      this.#o.emit('changed', { reason: 'key' });
      return;
    }
    const trimmed = key.trim();
    if (trimmed === '' || trimmed.length > KEY_LENGTH || /\s/.test(trimmed)) {
      throw new RpcError('invalid_params', 'The key must be one line without spaces');
    }
    const secrets = this.#o.secrets;
    if (secrets === null) {
      throw new RpcError('voice.no_secure_store', 'The OS-protected store is not available');
    }
    const cipher = await secrets.encrypt(trimmed);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, cipher);
    this.#o.log.info('cloud key saved', { provider });
    this.#o.emit('changed', { reason: 'key' });
  }

  // -------------------------------------------------------------------- gpu

  async retryGpu(): Promise<void> {
    await rm(statePath(this.#o.paths, 'gpuFailure'), { force: true });
    this.#o.emit('changed', { reason: 'gpu' });
  }

  shutdown(): void {
    for (const active of this.#active.values()) active.controller.abort();
  }
}

async function folderSize(folder: string): Promise<number> {
  let total = 0;
  let entries: string[];
  try {
    entries = await readdir(folder);
  } catch {
    return 0;
  }
  for (const entry of entries) {
    try {
      const info = await stat(join(folder, entry));
      total += info.isDirectory() ? await folderSize(join(folder, entry)) : info.size;
    } catch {
      // Gone already.
    }
  }
  return total;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
