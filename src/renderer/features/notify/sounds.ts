/**
 * The app's two sounds, synthesized (no audio files): "finished", a soft
 * rising pair of notes, and "needs you", the same note twice, brighter.
 * The audio context is created on the first sound and suspended as soon as
 * each sound has played, so nothing runs between sounds.
 */
import { getSetting } from '../../lib/settings';

export type SoundName = 'finished' | 'needsYou';

interface Note {
  /** Hz. */
  readonly pitch: number;
  /** Seconds after the start. */
  readonly at: number;
  /** Seconds the note rings. */
  readonly length: number;
  /** 0 – 1, before the volume. */
  readonly level: number;
}

/** E5 then A5: up a fourth, the second a little quieter. */
const FINISHED: readonly Note[] = [
  { pitch: 659.25, at: 0, length: 0.42, level: 0.9 },
  { pitch: 880, at: 0.11, length: 0.55, level: 0.75 },
];

/** B5 twice, short: a knock rather than a chime. */
const NEEDS_YOU: readonly Note[] = [
  { pitch: 987.77, at: 0, length: 0.22, level: 0.85 },
  { pitch: 987.77, at: 0.16, length: 0.3, level: 0.85 },
];

const SOUNDS: Readonly<Record<SoundName, readonly Note[]>> = {
  finished: FINISHED,
  needsYou: NEEDS_YOU,
};

/** What a test can read about the audio graph (development builds only). */
export interface SoundProbe {
  /** `none` until the first sound. */
  readonly context: AudioContextState | 'none';
  readonly played: number;
  readonly last: SoundName | null;
  /** Sounds still ringing. */
  readonly ringing: number;
}

let context: AudioContext | null = null;
let played = 0;
let last: SoundName | null = null;
let ringing = 0;

export function soundProbe(): SoundProbe {
  return { context: context?.state ?? 'none', played, last, ringing };
}

/** Volume 0 – 100 to a gain: perceived loudness grows with the square. */
function gainOf(volume: number): number {
  const share = Math.min(100, Math.max(0, volume)) / 100;
  return share * share * 0.35;
}

/** Plays a sound now, at `volume` (0 – 100; the setting when left out). */
export async function playSound(name: SoundName, volume?: number): Promise<void> {
  context ??= new AudioContext({ latencyHint: 'interactive' });
  const audio = context;
  if (audio.state === 'suspended') await audio.resume();
  const level = gainOf(volume ?? getSetting('notify.volume'));
  const start = audio.currentTime + 0.01;
  const notes = SOUNDS[name];
  played++;
  last = name;
  ringing++;

  const master = audio.createGain();
  master.gain.value = level;
  master.connect(audio.destination);
  let end = start;
  let pending = notes.length;
  const done = (): void => {
    pending--;
    if (pending > 0) return;
    master.disconnect();
    ringing--;
    // Nothing runs between sounds.
    if (ringing === 0 && audio.state === 'running') void audio.suspend();
  };
  for (const note of notes) {
    const at = start + note.at;
    const stop = at + note.length;
    end = Math.max(end, stop);
    // A sine with a little of its octave: round, not a beep.
    for (const [ratio, share] of [
      [1, 1],
      [2, 0.12],
    ] as const) {
      const oscillator = audio.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = note.pitch * ratio;
      const envelope = audio.createGain();
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(note.level * share, at + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.0001, stop);
      oscillator.connect(envelope);
      envelope.connect(master);
      oscillator.start(at);
      oscillator.stop(stop + 0.02);
      if (ratio === 1) oscillator.onended = done;
      else oscillator.onended = () => envelope.disconnect();
    }
  }
}

/** The sound of a notification kind; `null` for kinds that make none. */
export function soundOf(kind: string): SoundName | null {
  if (kind === 'needsYou' || kind === 'failed') return 'needsYou';
  if (kind === 'done' || kind === 'routine') return 'finished';
  return null;
}
