import { readFileSync } from 'node:fs';
import { ENGINE_VERSION, type LocalModelId, SPEECH_SAMPLE_RATE } from '../shared/voice';
import clipPath from './assets/bench-en.wav?asset';
import { decodeWav, int16ToFloat32 } from './audio';
import type { LoadedModel } from './engine';
import {
  parseSpeeds,
  readJson,
  type SpeedRecord,
  statePath,
  type VoicePaths,
  writeJson,
} from './paths';

/**
 * This PC's own speed: the bundled clip (about 11 s of synthesized English
 * speech) transcribed once with the model already loaded and warmed, scaled
 * to seconds per 30 s of speech. Recorded with the engine version and the
 * device, so a change of either measures again.
 */

export function benchClip(): Float32Array {
  const wav = decodeWav(new Uint8Array(readFileSync(clipPath)));
  if (wav.sampleRate !== SPEECH_SAMPLE_RATE) throw new Error('The bench clip is not 16 kHz');
  return int16ToFloat32(wav.samples);
}

export async function measure(loaded: LoadedModel): Promise<number> {
  const clip = benchClip();
  const language = loaded.caps.languages.length > 1 ? { language: 'en' } : {};
  const started = performance.now();
  await loaded.session.run(clip, language);
  const seconds = (performance.now() - started) / 1000;
  return Math.round(((seconds * 30) / (clip.length / SPEECH_SAMPLE_RATE)) * 100) / 100;
}

export function recordSpeed(
  paths: VoicePaths,
  modelId: LocalModelId,
  loaded: LoadedModel,
  secondsPer30: number,
): void {
  const file = statePath(paths, 'speed');
  const speeds = parseSpeeds(readJson(file));
  const record: SpeedRecord = {
    secondsPer30,
    backend: loaded.backend,
    device: loaded.device,
    engine: ENGINE_VERSION,
    memoryMB: Math.round(process.memoryUsage().rss / 1_048_576),
    at: Date.now(),
  };
  writeJson(file, { ...speeds, [modelId]: record });
}
