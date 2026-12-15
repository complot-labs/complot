import { existsSync, mkdirSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Logger } from '../../node/log';
import { ENGINE_VERSION, VOICE_MODEL } from '../../shared/voice';
import { catalog, localModel } from '../../voice/catalog';
import { modelFile, statePath, vadFile, voicePaths } from '../../voice/paths';
import { hashPath } from './downloads';
import { VoiceService } from './service';

const log: Logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => log,
};

let root = '';
let gpu: 'auto' | 'off' = 'auto';
let events: Array<{ event: string; payload: unknown }> = [];
let fetched = 0;

function service(): VoiceService {
  return new VoiceService({
    paths: voicePaths(join(root, 'data'), {}),
    log,
    settings: { gpu: () => gpu },
    emit: (event, payload) => events.push({ event, payload }),
    downloads: {
      fetch: async () => {
        fetched++;
        return new Response('gone', { status: 404 });
      },
      freeSpace: async () => Number.MAX_SAFE_INTEGER,
      sleep: async () => undefined,
      candidates: () => [],
    },
  });
}

/** Pretends the model was downloaded and verified (the bytes are not real). */
function fakeInstall(): void {
  const paths = voicePaths(join(root, 'data'), {});
  const entry = localModel(VOICE_MODEL);
  const file = modelFile(paths, entry);
  mkdirSync(join(file, '..'), { recursive: true });
  // A stand-in of the right size, filled with zeros.
  writeFileSync(file, '');
  truncateSync(file, entry.bytes);
  writeFileSync(hashPath(file), `${entry.sha256}\n`);
  const vad = vadFile(paths);
  mkdirSync(join(vad, '..'), { recursive: true });
  writeFileSync(vad, Buffer.alloc(catalog.vad.bytes));
  writeFileSync(hashPath(vad), `${catalog.vad.sha256}\n`);
}

beforeEach(() => {
  root = join(tmpdir(), `complot-voice-svc-${process.pid}-${Date.now()}`);
  mkdirSync(root, { recursive: true });
  gpu = 'auto';
  events = [];
  fetched = 0;
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('the one voice model', () => {
  it('says it is not here, at no cost', async () => {
    const state = await service().state();
    expect(state.model.id).toBe(VOICE_MODEL);
    expect(state.model.install.kind).toBe('absent');
    expect(state.model.needsMeasure).toBe(false);
    expect(existsSync(join(root, 'data'))).toBe(false);
  });

  it('asks to measure this computer until its speed is recorded', async () => {
    fakeInstall();
    expect((await service().state()).model.needsMeasure).toBe(true);
    const paths = voicePaths(join(root, 'data'), {});
    mkdirSync(paths.state, { recursive: true });
    const record = { secondsPer30: 2, backend: 'cpu', device: 'CPU', engine: ENGINE_VERSION };
    writeFileSync(
      statePath(paths, 'speed'),
      JSON.stringify({ [VOICE_MODEL]: { ...record, memoryMB: 900, at: 1 } }),
    );
    expect((await service().state()).model.needsMeasure).toBe(false);
    // The engine moved to the graphics processor: the old figure is stale.
    writeFileSync(
      statePath(paths, 'engine'),
      JSON.stringify({ backend: 'gpu', device: 'iGPU', engine: ENGINE_VERSION, at: 2 }),
    );
    expect((await service().state()).model.needsMeasure).toBe(true);
  });

  it('is ready at once when it is here', async () => {
    fakeInstall();
    expect(await service().prepare()).toEqual({ kind: 'installed' });
    expect(fetched).toBe(0);
  });

  it('fetches itself the first time it is needed, and again after a failure', async () => {
    const voice = service();
    expect((await voice.prepare()).kind).toBe('downloading');
    await vi.waitFor(() => {
      const kinds = events
        .filter((e) => e.event === 'progress')
        .map((e) => (e.payload as { install: { kind: string } }).install.kind);
      expect(kinds).toContain('failed');
    });
    expect((await voice.state()).model.install.kind).toBe('failed');
    const before = fetched;
    expect((await voice.prepare()).kind).toBe('downloading');
    await vi.waitFor(() => expect(fetched).toBeGreaterThan(before));
  });

  it('deletes models it no longer offers and keys for services it no longer calls', async () => {
    fakeInstall();
    const paths = voicePaths(join(root, 'data'), {});
    mkdirSync(join(paths.models, 'canary-180m-flash'), { recursive: true });
    mkdirSync(join(paths.state, 'keys'), { recursive: true });
    writeFileSync(join(paths.state, 'keys', 'groq.key'), 'sealed');
    await service().prepare();
    await vi.waitFor(() => {
      expect(existsSync(join(paths.models, 'canary-180m-flash'))).toBe(false);
      expect(existsSync(join(paths.state, 'keys'))).toBe(false);
    });
    expect(existsSync(modelFile(paths, localModel(VOICE_MODEL)))).toBe(true);
    expect(existsSync(vadFile(paths))).toBe(true);
  });

  it('runs on the processor after the graphics processor failed, and can try again', async () => {
    const paths = voicePaths(join(root, 'data'), {});
    mkdirSync(paths.state, { recursive: true });
    writeFileSync(
      statePath(paths, 'gpuFailure'),
      JSON.stringify({ at: 5, engine: ENGINE_VERSION, reason: 'exit 3221225477' }),
    );
    const voice = service();
    expect((await voice.state()).gpuFailure).toEqual({ at: 5, reason: 'exit 3221225477' });
    await voice.retryGpu();
    expect((await voice.state()).gpuFailure).toBeNull();
  });
});

describe('where models live', () => {
  it('keeps models out of the roaming profile', () => {
    const paths = voicePaths('C:\\Users\\me\\AppData\\Roaming\\ComplotDesktop', {
      APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
    });
    expect(paths.models).toBe('C:\\Users\\me\\AppData\\Local\\ComplotDesktop\\speech-models');
    expect(paths.state).toBe('C:\\Users\\me\\AppData\\Roaming\\ComplotDesktop\\voice');
  });

  it('keeps them inside a data folder chosen on purpose', () => {
    const paths = voicePaths('D:\\work\\.tmp\\run', {
      APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
      LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
    });
    expect(paths.models).toBe('D:\\work\\.tmp\\run\\speech-models');
  });
});
