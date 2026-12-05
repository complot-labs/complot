import { describe, expect, it } from 'vitest';
import { decodeWav, encodeWav, quietestCut, splitAtQuiet } from './audio';

function tone(seconds: number, amplitude: number, rate = 16_000): Int16Array {
  const out = new Int16Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.round(Math.sin((i / rate) * 2 * Math.PI * 220) * amplitude * 32767);
  }
  return out;
}

describe('pcm helpers', () => {
  it('writes and reads back a 16-bit mono WAV', () => {
    const samples = tone(0.5, 0.5);
    const wav = encodeWav(samples, 16_000);
    expect(wav.length).toBe(44 + samples.length * 2);
    const back = decodeWav(wav);
    expect(back.sampleRate).toBe(16_000);
    expect([...back.samples]).toEqual([...samples]);
  });

  it('refuses what it cannot read', () => {
    expect(() => decodeWav(new Uint8Array(10))).toThrow();
  });

  it('finds the quiet moment', () => {
    const samples = new Int16Array(16_000 * 3);
    samples.set(tone(1, 0.5), 0);
    samples.set(tone(1, 0.5), 16_000 * 2);
    const cut = quietestCut(samples, 0, samples.length, 800);
    expect(cut).toBeGreaterThan(16_000);
    expect(cut).toBeLessThan(16_000 * 2);
  });

  it('splits a long recording into pieces that cover everything', () => {
    const samples = new Int16Array(16_000 * 25);
    samples.set(tone(25, 0.4));
    // Quiet stretches at 9 s and 18 s.
    samples.fill(0, 16_000 * 9, 16_000 * 9.2);
    samples.fill(0, 16_000 * 18, 16_000 * 18.2);
    const pieces = splitAtQuiet(samples, 16_000 * 10, 16_000 * 3, 800);
    expect(pieces.length).toBe(3);
    expect(pieces[0]?.[0]).toBe(0);
    expect(pieces.at(-1)?.[1]).toBe(samples.length);
    for (let i = 1; i < pieces.length; i++) expect(pieces[i]?.[0]).toBe(pieces[i - 1]?.[1]);
    for (const [start, end] of pieces) expect(end - start).toBeLessThanOrEqual(16_000 * 10);
    expect((pieces[0]?.[1] ?? 0) / 16_000).toBeCloseTo(9.1, 0);
  });
});
