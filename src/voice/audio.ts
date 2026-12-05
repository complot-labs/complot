/**
 * Small, pure helpers for 16-bit mono PCM: conversion, WAV files, loudness,
 * and finding a quiet place to cut. Shared by the speech process and tests.
 */

export function int16ToFloat32(samples: Int16Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = (samples[i] ?? 0) / 32768;
  return out;
}

/** A 44-byte RIFF header and the samples: 16-bit little-endian mono PCM. */
export function encodeWav(samples: Int16Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, text: string): void => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i);
  };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i] ?? 0, true);
  return bytes;
}

export interface DecodedWav {
  readonly sampleRate: number;
  /** Mono: channels are averaged. */
  readonly samples: Int16Array;
}

/** Reads a 16-bit PCM WAV file. Throws on anything else. */
export function decodeWav(bytes: Uint8Array): DecodedWav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number): string =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE')
    throw new Error('Not a WAV file');
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ') {
      if (view.getUint16(body, true) !== 1) throw new Error('Only PCM WAV files are read');
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      if (bits !== 16 || channels < 1) throw new Error('Only 16-bit PCM WAV files are read');
      const frames = Math.floor(Math.min(size, bytes.length - body) / (2 * channels));
      const samples = new Int16Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++)
          sum += view.getInt16(body + (i * channels + c) * 2, true);
        samples[i] = Math.round(sum / channels);
      }
      return { sampleRate, samples };
    }
    offset = body + size + (size % 2);
  }
  throw new Error('The WAV file has no audio');
}

/** Root-mean-square of a span, 0 … 1. */
export function rms(samples: Float32Array | Int16Array, start = 0, end = samples.length): number {
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  let sum = 0;
  const from = Math.max(0, start);
  const to = Math.min(samples.length, end);
  for (let i = from; i < to; i++) {
    const value = (samples[i] ?? 0) * scale;
    sum += value * value;
  }
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

/**
 * The quietest place to cut inside `[from, to)`: the middle of the window of
 * `window` samples with the least energy. Windows step by half their size.
 */
export function quietestCut(
  samples: Float32Array | Int16Array,
  from: number,
  to: number,
  window: number,
): number {
  const start = Math.max(0, Math.floor(from));
  const end = Math.min(samples.length, Math.floor(to));
  if (end - start <= window) return Math.floor((start + end) / 2);
  const step = Math.max(1, Math.floor(window / 2));
  let best = start;
  let bestEnergy = Number.POSITIVE_INFINITY;
  for (let at = start; at + window <= end; at += step) {
    const energy = rms(samples, at, at + window);
    if (energy < bestEnergy) {
      bestEnergy = energy;
      best = at;
    }
  }
  return best + Math.floor(window / 2);
}

/**
 * Splits a long recording into pieces of at most `maxSamples`, each cut at
 * the quietest `window` inside its last `searchSamples`. Returns `[start, end)`
 * pairs covering everything.
 */
export function splitAtQuiet(
  samples: Int16Array,
  maxSamples: number,
  searchSamples: number,
  window: number,
): Array<readonly [number, number]> {
  const pieces: Array<readonly [number, number]> = [];
  let start = 0;
  while (samples.length - start > maxSamples) {
    const limit = start + maxSamples;
    const cut = quietestCut(samples, limit - searchSamples, limit, window);
    const end = cut > start ? cut : limit;
    pieces.push([start, end]);
    start = end;
  }
  if (samples.length > start || pieces.length === 0) pieces.push([start, samples.length]);
  return pieces;
}
