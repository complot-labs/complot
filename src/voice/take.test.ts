import { describe, expect, it } from 'vitest';
import { SPEECH_SAMPLE_RATE, VOICE_MODEL } from '../shared/voice';
import { localModel } from './catalog';
import type { LoadedModel } from './engine';
import { LocalTake } from './take';

/** The engine, faked: it "hears" as many tenths of a second as it is given. */
function fakeModel(): { loaded: LoadedModel; runs: number[] } {
  const runs: number[] = [];
  const session = {
    run: async (pcm: Float32Array) => {
      runs.push(pcm.length);
      return { text: `heard ${Math.round((pcm.length / SPEECH_SAMPLE_RATE) * 10)}` };
    },
  };
  const loaded = {
    entry: localModel(VOICE_MODEL),
    session,
    vad: null,
    caps: { languages: ['en', 'es'], supportsLanguageDetect: true },
  } as unknown as LoadedModel;
  return { loaded, runs };
}

/** `seconds` of a loud tone (speech, for the loudness detector) or of silence. */
function audio(seconds: number, loud: boolean): Int16Array[] {
  const chunk = SPEECH_SAMPLE_RATE / 20;
  const out: Int16Array[] = [];
  for (let at = 0; at < seconds * SPEECH_SAMPLE_RATE; at += chunk) {
    const pcm = new Int16Array(chunk);
    if (loud) for (let i = 0; i < chunk; i++) pcm[i] = Math.round(Math.sin((at + i) / 5) * 8000);
    out.push(pcm);
  }
  return out;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

describe('a take with a model that decodes whole phrases', () => {
  it('shows the phrase being said, then the phrase a pause ended', async () => {
    const { loaded } = fakeModel();
    const seen: Array<{ committed: string; tentative: string }> = [];
    const take = new LocalTake(Promise.resolve(loaded), ['es'], {
      partial: (committed, tentative) => seen.push({ committed, tentative }),
    });
    for (const pcm of audio(3, true)) {
      take.push(pcm);
      await settle();
    }
    const live = seen.filter((event) => event.tentative !== '');
    // About once a second while the voice goes on, each preview longer than the last.
    expect(live.length).toBeGreaterThanOrEqual(2);
    expect(live.every((event) => event.committed === '')).toBe(true);
    expect(live.at(-1)?.tentative).not.toBe(live[0]?.tentative);

    for (const pcm of audio(1, false)) {
      take.push(pcm);
      await settle();
    }
    const ended = seen.at(-1);
    expect(ended?.tentative).toBe('');
    expect(ended?.committed).toMatch(/^heard \d+$/);

    const result = await take.finish();
    expect(result.text).toBe(ended?.committed);
  });

  it('says nothing more once cancelled', async () => {
    const { loaded, runs } = fakeModel();
    const seen: string[] = [];
    const take = new LocalTake(Promise.resolve(loaded), [], {
      partial: (_committed, tentative) => seen.push(tentative),
    });
    const chunks = audio(3, true);
    for (const pcm of chunks.slice(0, 10)) take.push(pcm);
    take.cancel();
    for (const pcm of chunks.slice(10)) take.push(pcm);
    await settle();
    expect(seen).toEqual([]);
    expect(runs).toEqual([]);
  });
});
