import type { Capabilities } from 'transcribe-cpp';
import { describe, expect, it } from 'vitest';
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
  const ultra = localModel('parakeet-ultra');
  const canary = localModel('canary-1b-v2');
  const english = localModel('parakeet-unified-en');

  it('tells a model that must be told the person’s main language', () => {
    expect(chooseLanguage(canary, caps(['en', 'es', 'de'], false), ['es', 'en'])).toBe('es');
  });

  it('lets a model that can tell languages apart choose among several', () => {
    expect(chooseLanguage(ultra, caps(['en', 'es', 'de'], true), ['es', 'en'])).toBeNull();
    // One language: no reason to let it guess.
    expect(chooseLanguage(ultra, caps(['en', 'es', 'de'], true), ['es'])).toBe('es');
  });

  it('never tells a single-language model anything', () => {
    expect(chooseLanguage(english, caps(['en'], false), ['en'])).toBeNull();
  });

  it('maps the app’s codes onto a model’s spelling', () => {
    expect(chooseLanguage(canary, caps(['jw', 'en'], false), ['jv'])).toBe('jw');
    const streaming = localModel('nemotron-3.5-streaming');
    expect(chooseLanguage(streaming, caps(['en-US', 'es-US', 'es-ES'], true), ['es'])).toBe(
      'es-US',
    );
    expect(chooseLanguage(streaming, caps(['en-US', 'nb-NO'], true), ['nb'])).toBe('nb-NO');
  });

  it('never guesses the language from the interface', () => {
    expect(codeOf(() => chooseLanguage(canary, caps(['en', 'es'], false), []))).toBe('no_language');
    expect(chooseLanguage(ultra, caps(['en', 'es'], true), [])).toBeNull();
  });

  it('refuses a language the model does not hear', () => {
    expect(codeOf(() => chooseLanguage(canary, caps(['en', 'es'], false), ['ja']))).toBe(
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
        engine: { kind: 'local', modelId: 'canary-180m-flash' },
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
      engine: { kind: 'local', modelId: 'canary-180m-flash' },
      languages: ['es'],
      keepLoaded: '15',
    };
    expect(parseToSpeech({ ...start, engine: { kind: 'local', modelId: '../x' } })).toBeNull();
    expect(
      parseToSpeech({ ...start, engine: { kind: 'cloud', modelId: 'parakeet-ultra' } }),
    ).toBeNull();
    expect(parseToSpeech({ ...start, languages: ['Spanish'] })).toBeNull();
    expect(parseToSpeech({ ...start, take: 'a b' })).toBeNull();
    expect(parseToSpeech({ type: 'audio', take: 't1', pcm: new ArrayBuffer(3) })).toBeNull();
    expect(parseToSpeech({ type: 'audio', take: 't1', pcm: new ArrayBuffer(1 << 20) })).toBeNull();
    expect(parseToSpeech({ type: 'eval' })).toBeNull();
    expect(parseToSpeech(null)).toBeNull();
  });
});
