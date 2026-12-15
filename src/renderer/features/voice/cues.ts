/**
 * The microphone's two cues, synthesized (no audio files): when listening
 * starts, two soft notes rising (open); when it ends, the same two falling
 * (close). Quiet, short and round. A cue is never part of a take: while it
 * rings, and a little after (the speaker's and the microphone's own delays),
 * what the microphone hears is treated as silence (`cueRinging`). The audio
 * context is suspended as soon as a cue has played, so nothing runs between.
 * Settings › Voice › Sounds turns them off.
 */
import { getSetting } from '../../lib/settings';

export type Cue = 'open' | 'close';

/** D5 and A5: a fifth, up to open, down to close. */
const PITCHES: Readonly<Record<Cue, readonly [number, number]>> = {
  open: [587.33, 880],
  close: [880, 587.33],
};
/** Seconds: each note rings this long, the second starts this much after the first. */
const NOTE_S = 0.09;
const STEP_S = 0.065;
/** A modest level: well under the app's notification sounds. */
const LEVEL = 0.06;
/** Milliseconds after a cue ends during which the microphone may still hear it. */
const HEARD_AFTER_MS = 220;

let context: AudioContext | null = null;
let ringingUntil = 0;
let ringing = 0;

/** A cue rings now, or did a moment ago: what the microphone hears is not speech. */
export function cueRinging(now: number = performance.now()): boolean {
  return now < ringingUntil;
}

/** Plays a cue, unless the setting is off or this window cannot make sound. */
export async function playCue(cue: Cue): Promise<void> {
  if (!getSetting('voice.sounds') || typeof AudioContext === 'undefined') return;
  const total = STEP_S + NOTE_S;
  // Guarded from the moment it is asked for: the context may take a moment to wake.
  ringingUntil = Math.max(ringingUntil, performance.now() + total * 1000 + HEARD_AFTER_MS);
  context ??= new AudioContext({ latencyHint: 'interactive' });
  const audio = context;
  if (audio.state === 'suspended') await audio.resume();
  ringingUntil = Math.max(ringingUntil, performance.now() + total * 1000 + HEARD_AFTER_MS);
  ringing++;

  const start = audio.currentTime + 0.005;
  const master = audio.createGain();
  master.gain.value = LEVEL;
  master.connect(audio.destination);
  let pending = 2;
  const done = (): void => {
    pending--;
    if (pending > 0) return;
    master.disconnect();
    ringing--;
    if (ringing === 0 && audio.state === 'running') void audio.suspend();
  };
  PITCHES[cue].forEach((pitch, index) => {
    const at = start + index * STEP_S;
    const stop = at + NOTE_S;
    const oscillator = audio.createOscillator();
    oscillator.type = 'sine';
    oscillator.frequency.value = pitch;
    const envelope = audio.createGain();
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(1, at + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.0001, stop);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.onended = () => {
      envelope.disconnect();
      done();
    };
    oscillator.start(at);
    oscillator.stop(stop + 0.02);
  });
}
