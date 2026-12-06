import { describe, expect, it } from 'vitest';
import { catalog } from '../voice/catalog';
import {
  acceleratorOf,
  accuracyTier,
  rateAccuracy,
  recommendModel,
  speedBars,
  voiceSettings,
} from './voice';

describe('accuracy word', () => {
  it('follows the published limits, inclusive', () => {
    expect(accuracyTier(0)).toBe('excellent');
    expect(accuracyTier(3)).toBe('excellent');
    expect(accuracyTier(3.01)).toBe('very-good');
    expect(accuracyTier(6)).toBe('very-good');
    expect(accuracyTier(10)).toBe('good');
    expect(accuracyTier(10.5)).toBe('fair');
    expect(accuracyTier(20)).toBe('fair');
    expect(accuracyTier(20.01)).toBe('poor');
  });

  const model = { languages: ['en', 'es', 'ja'], wordErrorRate: { en: 4.2, es: 2.5 } };

  it('is decided by the worse of the person’s languages', () => {
    expect(rateAccuracy(model, ['es'])).toEqual({
      kind: 'rated',
      tier: 'excellent',
      percent: 2.5,
      language: 'es',
    });
    expect(rateAccuracy(model, ['es', 'en'])).toEqual({
      kind: 'rated',
      tier: 'very-good',
      percent: 4.2,
      language: 'en',
    });
  });

  it('says when a language is not heard at all', () => {
    expect(rateAccuracy(model, ['es', 'de'])).toEqual({ kind: 'unheard', language: 'de' });
  });

  it('says "not measured" instead of guessing', () => {
    expect(rateAccuracy(model, ['ja'])).toEqual({ kind: 'unmeasured', language: 'ja' });
    // A cloud model with no published language list hears anything, measured nothing.
    expect(rateAccuracy({ languages: null, wordErrorRate: {} }, ['es'])).toEqual({
      kind: 'unmeasured',
      language: 'es',
    });
  });

  it('asks for languages before rating', () => {
    expect(rateAccuracy(model, [])).toEqual({ kind: 'no-languages' });
  });
});

describe('speed bars', () => {
  it('maps seconds per 30 s onto 0-4 bars', () => {
    expect(speedBars(1.38)).toBe(4);
    expect(speedBars(1.99)).toBe(4);
    expect(speedBars(2)).toBe(3);
    expect(speedBars(3.49)).toBe(3);
    expect(speedBars(3.5)).toBe(2);
    expect(speedBars(7.49)).toBe(2);
    expect(speedBars(7.5)).toBe(1);
    expect(speedBars(19.9)).toBe(1);
    expect(speedBars(20)).toBe(0);
    expect(speedBars(20.98)).toBe(0);
  });
});

describe('recommended model', () => {
  const candidates = catalog.local.map((model) => ({
    id: model.id,
    languages: model.languages,
    wordErrorRate: model.wordErrorRate,
    secondsPer30: model.secondsPer30s.cpu,
  }));

  it('picks the most accurate fast model for the person’s languages', () => {
    expect(recommendModel(candidates, ['es'])).toBe('parakeet-ultra');
    expect(recommendModel(candidates, ['en'])).toBe('parakeet-unified-en');
    expect(recommendModel(candidates, ['es', 'en'])).toBe('parakeet-ultra');
  });

  it('never recommends a model too slow for this computer', () => {
    const slowPc = candidates.map((c) => ({ ...c, secondsPer30: c.secondsPer30 * 4 }));
    // Only the small model stays under the limit on a computer four times slower.
    expect(recommendModel(slowPc, ['es'])).toBe('canary-180m-flash');
  });

  it('recommends nothing without languages or without a measured fit', () => {
    expect(recommendModel(candidates, [])).toBeNull();
    // Japanese: no local model has a measured word error rate for it.
    expect(recommendModel(candidates, ['ja'])).toBeNull();
  });

  it('breaks a tie with speed', () => {
    const tie = [
      { id: 'a', languages: ['es'], wordErrorRate: { es: 3 }, secondsPer30: 3 },
      { id: 'b', languages: ['es'], wordErrorRate: { es: 3 }, secondsPer30: 2 },
    ];
    expect(recommendModel(tie, ['es'])).toBe('b');
  });
});

describe('voice settings', () => {
  it('keeps the person’s languages in order and refuses junk', () => {
    const { parse } = voiceSettings.languages;
    expect(parse(['es', 'en'])).toEqual(['es', 'en']);
    expect(parse(['es', 'es'])).toBeUndefined();
    expect(parse(['ES'])).toBeUndefined();
    expect(parse('es')).toBeUndefined();
    expect(voiceSettings.languages.default).toEqual([]);
  });

  it('remembers a microphone by id and label', () => {
    const { parse } = voiceSettings.microphone;
    expect(parse(null)).toBeNull();
    expect(parse({ id: 'abc', label: 'USB mic' })).toEqual({ id: 'abc', label: 'USB mic' });
    expect(parse({ id: 1, label: 'x' })).toBeUndefined();
  });

  it('starts with no model and dictation that never guesses a language', () => {
    expect(voiceSettings.model.default).toBe('');
    expect(voiceSettings.echoCancellation.default).toBe(false);
    expect(voiceSettings.globalShortcut.default).toBe(false);
    expect(voiceSettings.micReady.default).toBe('focused');
  });
});

describe('the keys of the shortcut outside Complot', () => {
  it('needs Ctrl, Alt or Win with one key, and names it as the system does', () => {
    expect(acceleratorOf('Ctrl+Alt+Space')).toBe('Ctrl+Alt+Space');
    expect(acceleratorOf('Ctrl+Alt+Shift+F9')).toBe('Ctrl+Alt+Shift+F9');
    expect(acceleratorOf('Meta+K')).toBe('Super+K');
    expect(acceleratorOf('Alt+ArrowLeft')).toBe('Alt+Left');
    expect(acceleratorOf('Ctrl++')).toBe('Ctrl+Plus');
    expect(acceleratorOf('Ctrl+Enter')).toBe('Ctrl+Return');
    expect(acceleratorOf('F9')).toBeNull();
    expect(acceleratorOf('Shift+K')).toBeNull();
    expect(acceleratorOf('Ctrl+Alt')).toBeNull();
    expect(acceleratorOf('Ctrl+Dead')).toBeNull();
  });

  it('is a setting of its own that refuses keys the system cannot take', () => {
    const { parse } = voiceSettings.globalKeys;
    expect(voiceSettings.globalKeys.default).toBe('Ctrl+Alt+Space');
    expect(parse('Ctrl+Alt+Shift+F9')).toBe('Ctrl+Alt+Shift+F9');
    expect(parse('F9')).toBeUndefined();
    expect(parse(42)).toBeUndefined();
  });
});
