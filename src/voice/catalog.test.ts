import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLOUD_MODEL_IDS, LOCAL_MODEL_IDS } from '../shared/voice';
import { catalog, validateCatalog } from './catalog';
import raw from './catalog.json';

const LICENSES = join(import.meta.dirname, '../../resources/licenses/speech-models');

function copy(): typeof raw {
  return structuredClone(raw);
}

describe('speech model catalog', () => {
  it('lists the six local models and the cloud ones, in order', () => {
    expect(catalog.local.map((m) => m.id)).toEqual([...LOCAL_MODEL_IDS]);
    expect(catalog.cloud.map((m) => m.id)).toEqual([...CLOUD_MODEL_IDS]);
  });

  it('pins every file to a revision, a size and a SHA-256', () => {
    for (const file of [catalog.vad, ...catalog.local]) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
      expect(file.url).toContain(`/${file.file}?`);
      expect(Number.isSafeInteger(file.bytes) && file.bytes > 0).toBe(true);
    }
    const hashes = [catalog.vad, ...catalog.local].map((file) => file.sha256);
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('rates only languages a model hears, from the named test set', () => {
    expect(catalog.benchmark.testSet).toBe('FLEURS');
    for (const model of catalog.local) {
      for (const code of Object.keys(model.wordErrorRate)) {
        expect(model.languages).toContain(code);
      }
      expect(model.secondsPer30s.cpu).toBeGreaterThan(0);
    }
  });

  it('ships a license text for every license it names', () => {
    const shipped = readdirSync(LICENSES);
    const expected: Record<string, string> = {
      'CC-BY-4.0': 'CC-BY-4.0.txt',
      'OpenMDW-1.1': 'OpenMDW-1.1.txt',
      'NVIDIA-Open-Model-License': 'NVIDIA-Open-Model-License.txt',
    };
    for (const model of [...catalog.local, catalog.vad]) {
      const mit = model.id === catalog.vad.id ? 'silero-vad-MIT.txt' : 'whisper-MIT.txt';
      const text = model.license === 'MIT' ? mit : expected[model.license];
      expect(text, model.license).toBeDefined();
      expect(shipped).toContain(text);
    }
    for (const notice of shipped.filter((name) => name.endsWith('.NOTICE.txt'))) {
      expect(existsSync(join(LICENSES, notice))).toBe(true);
    }
    expect(shipped.filter((name) => name.endsWith('.NOTICE.txt'))).toHaveLength(7);
  });

  it('refuses a file that is not pinned', () => {
    const unpinned = copy();
    const first = unpinned.local[0];
    if (first === undefined) throw new Error('empty catalog');
    first.url = first.url.replace(/resolve\/[0-9a-f]{40}/, 'resolve/main');
    expect(() => validateCatalog(unpinned)).toThrow(/not pinned/);
  });

  it('refuses a malformed hash', () => {
    const bad = copy();
    bad.vad.sha256 = 'XYZ';
    expect(() => validateCatalog(bad)).toThrow(/SHA-256/);
  });

  it('refuses a rate for a language the model does not hear', () => {
    const bad = copy();
    const model = bad.local[3];
    if (model === undefined) throw new Error('empty catalog');
    (model.wordErrorRate as Record<string, number>).fr = 5;
    expect(() => validateCatalog(bad)).toThrow(/does not hear/);
  });
});
