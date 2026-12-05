import { existsSync, mkdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../node/log';
import { ENGINE_VERSION } from '../../shared/voice';
import { catalog, localModel } from '../../voice/catalog';
import { keyFile, modelFile, statePath, vadFile, voicePaths } from '../../voice/paths';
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
let languages: string[] = [];
let model = '';
let gpu: 'auto' | 'off' = 'auto';
let events: Array<{ event: string; payload: unknown }> = [];

function service(secrets: { encrypt(text: string): Promise<string> } | null = null): VoiceService {
  return new VoiceService({
    paths: voicePaths(join(root, 'data'), {}),
    log,
    settings: {
      languages: () => languages,
      model: () => model,
      gpu: () => gpu,
      clearModel: () => {
        model = '';
      },
    },
    emit: (event, payload) => events.push({ event, payload }),
    secrets:
      secrets === null
        ? null
        : {
            encrypt: secrets.encrypt,
            decrypt: async () => '',
            trash: async () => undefined,
            reveal: async () => undefined,
            open: async () => undefined,
          },
  });
}

/** Pretends a model was downloaded and verified (the bytes are not real). */
function fakeInstall(id: 'canary-180m-flash' | 'parakeet-ultra', bytes?: number): void {
  const paths = voicePaths(join(root, 'data'), {});
  const entry = localModel(id);
  const file = modelFile(paths, entry);
  mkdirSync(join(file, '..'), { recursive: true });
  // A stand-in of the right size, filled with zeros.
  writeFileSync(file, '');
  truncateSync(file, bytes ?? entry.bytes);
  writeFileSync(hashPath(file), `${entry.sha256}\n`);
  const vad = vadFile(paths);
  mkdirSync(join(vad, '..'), { recursive: true });
  writeFileSync(vad, Buffer.alloc(catalog.vad.bytes));
  writeFileSync(hashPath(vad), `${catalog.vad.sha256}\n`);
}

beforeEach(() => {
  root = join(tmpdir(), `complot-voice-svc-${process.pid}-${Date.now()}`);
  mkdirSync(root, { recursive: true });
  languages = [];
  model = '';
  gpu = 'auto';
  events = [];
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('voice catalog view', () => {
  it('costs nothing and says nothing without languages', async () => {
    const state = await service().state();
    expect(state.local).toHaveLength(6);
    expect(state.local.every((m) => m.install.kind === 'absent')).toBe(true);
    expect(state.local.every((m) => m.accuracy.kind === 'no-languages')).toBe(true);
    expect(state.local.some((m) => m.recommended)).toBe(false);
    expect(state.local.every((m) => m.speed.source === 'reference')).toBe(true);
    expect(existsSync(join(root, 'data'))).toBe(false);
  });

  it('rates and recommends for the person’s languages', async () => {
    languages = ['es'];
    const state = await service().state();
    const ultra = state.local.find((m) => m.id === 'parakeet-ultra');
    expect(ultra?.recommended).toBe(true);
    expect(ultra?.accuracy).toMatchObject({ kind: 'rated', tier: 'very-good', percent: 3.06 });
    const english = state.local.find((m) => m.id === 'parakeet-unified-en');
    expect(english?.accuracy).toEqual({ kind: 'unheard', language: 'es' });
    const cloud = state.cloud.find((m) => m.id === 'openai-gpt-transcribe');
    expect(cloud?.accuracy.kind).toBe('unmeasured');
    expect(state.languages).toContain('es');
  });

  it('uses this computer’s measured speed once it exists, and asks to measure until then', async () => {
    languages = ['en'];
    fakeInstall('canary-180m-flash');
    const before = await service().state();
    const small = () => before.local.find((m) => m.id === 'canary-180m-flash');
    expect(small()?.install.kind).toBe('installed');
    expect(small()?.needsMeasure).toBe(true);

    const paths = voicePaths(join(root, 'data'), {});
    mkdirSync(paths.state, { recursive: true });
    writeFileSync(
      statePath(paths, 'speed'),
      JSON.stringify({
        'canary-180m-flash': {
          secondsPer30: 9,
          backend: 'cpu',
          device: 'CPU',
          engine: ENGINE_VERSION,
          memoryMB: 420,
          at: 1,
        },
      }),
    );
    const after = await service().state();
    const measured = after.local.find((m) => m.id === 'canary-180m-flash');
    expect(measured?.speed).toEqual({
      secondsPer30: 9,
      bars: 1,
      source: 'this-pc',
      backend: 'cpu',
      memoryMB: 420,
    });
    expect(measured?.needsMeasure).toBe(false);

    // The engine moved to the graphics processor: the old figure is stale.
    writeFileSync(
      statePath(paths, 'engine'),
      JSON.stringify({ backend: 'gpu', device: 'iGPU', engine: ENGINE_VERSION, at: 2 }),
    );
    const moved = (await service().state()).local.find((m) => m.id === 'canary-180m-flash');
    expect(moved?.needsMeasure).toBe(true);
    expect(moved?.speed.source).toBe('reference');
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

  it('deletes a model, says how much came back, and forgets it was in use', async () => {
    fakeInstall('canary-180m-flash');
    model = 'canary-180m-flash';
    const { freedBytes } = await service().remove('canary-180m-flash');
    const entry = localModel('canary-180m-flash');
    // The model, its record, and the detector no other model needs.
    expect(freedBytes).toBeGreaterThanOrEqual(entry.bytes + catalog.vad.bytes);
    expect(model).toBe('');
    const paths = voicePaths(join(root, 'data'), {});
    expect(existsSync(modelFile(paths, entry))).toBe(false);
    expect(existsSync(vadFile(paths))).toBe(false);
  });

  it('keeps the detector while another model needs it', async () => {
    fakeInstall('canary-180m-flash');
    fakeInstall('parakeet-ultra');
    await service().remove('canary-180m-flash');
    expect(existsSync(vadFile(voicePaths(join(root, 'data'), {})))).toBe(true);
  });

  it('stores a cloud key only as the OS-protected ciphertext', async () => {
    const voice = service({ encrypt: async (text) => `sealed(${text.length})` });
    await voice.setKey('groq', '  gsk_example_value_123  ');
    const file = keyFile(voicePaths(join(root, 'data'), {}), 'groq');
    expect(readFileSync(file, 'utf8')).toBe('sealed(21)');
    expect((await voice.state()).cloud.find((m) => m.provider === 'groq')?.hasKey).toBe(true);
    await voice.setKey('groq', null);
    expect(existsSync(file)).toBe(false);
    await expect(voice.setKey('groq', 'two words')).rejects.toThrow();
    await expect(service().setKey('groq', 'gsk_x')).rejects.toThrow(/OS-protected/);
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
