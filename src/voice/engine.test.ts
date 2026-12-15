import type { Capabilities } from 'transcribe-cpp';
import { describe, expect, it } from 'vitest';
import { VOICE_MODEL } from '../shared/voice';
import { localModel } from './catalog';
import { checkHeard, chooseLanguage, SpeechError } from './engine';
import { parseToSpeech } from './protocol';

function caps(languages: string[], detect: boolean): Capabilities {
  return { languages, supportsLanguageDetect: detect } as unknown as Capabilities;
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof SpeechError ? error.code : 'other';
  }
}

describe('the language a model is told', () => {
  const ultra = localModel(VOICE_MODEL);
  /** A model like the one in use that must be told the language. */
  const told = { ...ultra, detectsLanguage: false };
  const english = { ...ultra, detectsLanguage: false, languages: ['en'] };

  it('lets the model find the language itself, whatever the hint', () => {
    expect(chooseLanguage(ultra, caps(['en', 'es', 'de'], true), ['es'])).toBeNull();
    expect(chooseLanguage(ultra, caps(['en', 'es'], true), [])).toBeNull();
  });

  it('tells a model that must be told the hint', () => {
    expect(chooseLanguage(told, caps(['en', 'es', 'de'], false), ['es'])).toBe('es');
    expect(chooseLanguage(told, caps(['jw', 'en'], false), ['jv'])).toBe('jw');
    expect(codeOf(() => chooseLanguage(told, caps(['en', 'es'], false), []))).toBe('no_language');
  });

  it('never tells a single-language model anything', () => {
    expect(chooseLanguage(english, caps(['en'], false), ['en'])).toBeNull();
  });

  it('refuses a language the model does not hear', () => {
    expect(codeOf(() => chooseLanguage(told, caps(['en', 'es'], false), ['ja']))).toBe(
      'language_unsupported',
    );
    expect(codeOf(() => checkHeard(english, ['es']))).toBe('language_unsupported');
    expect(codeOf(() => checkHeard(english, ['es', 'en']))).toBeNull();
  });
});

describe('messages from a window', () => {
  it('accepts a well-formed take', () => {
    expect(
      parseToSpeech({
        type: 'start',
        take: 't1',
        engine: { kind: 'local', modelId: VOICE_MODEL },
        languages: ['es'],
        keepLoaded: '15',
      }),
    ).not.toBeNull();
    expect(parseToSpeech({ type: 'audio', take: 't1', pcm: new ArrayBuffer(1600) })).not.toBeNull();
  });

  it('refuses anything else', () => {
    const start = {
      type: 'start',
      take: 't1',
      engine: { kind: 'local', modelId: VOICE_MODEL },
      languages: ['es'],
      keepLoaded: '15',
    };
    expect(parseToSpeech({ ...start, engine: { kind: 'local', modelId: '../x' } })).toBeNull();
    expect(
      parseToSpeech({ ...start, engine: { kind: 'cloud', modelId: VOICE_MODEL } }),
    ).toBeNull();
    expect(parseToSpeech({ ...start, languages: ['Spanish'] })).toBeNull();
    expect(parseToSpeech({ ...start, take: 'a b' })).toBeNull();
    expect(parseToSpeech({ type: 'audio', take: 't1', pcm: new ArrayBuffer(3) })).toBeNull();
    expect(parseToSpeech({ type: 'audio', take: 't1', pcm: new ArrayBuffer(1 << 20) })).toBeNull();
    expect(parseToSpeech({ type: 'eval' })).toBeNull();
    expect(parseToSpeech(null)).toBeNull();
  });
});
