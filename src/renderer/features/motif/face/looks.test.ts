import { describe, expect, it } from 'vitest';
import {
  ARC_LOOKS,
  BEAT_MS,
  BURST_FRAMES,
  blinksNow,
  FACE_STATES,
  type GestureId,
  gestureCues,
  LOOKS,
  lengthOf,
  MANNERS,
  type MomentId,
  momentBetween,
  momentCues,
  newReading,
  PICTURE_MS,
  picturesOf,
  readSteps,
  SHARE,
  WORK_BLINK_BEATS,
} from './looks';

const GESTURES: readonly GestureId[] = ['blink', 'shift', 'swell', 'nod'];

const MOMENTS: readonly MomentId[] = ['listen', 'cheer', 'dismay', 'ask'];

/** A fixed sequence of rolls, so a gesture is the same every run. */
function rolls(): () => number {
  let index = 0;
  return () => {
    index++;
    return (index * 0.618033988749895) % 1;
  };
}

describe('looks and states', () => {
  it('has a pose for every state: a look, a form, and where the eyes rest', () => {
    for (const state of FACE_STATES) {
      const manner = MANNERS[state];
      expect(LOOKS).toContain(manner.look);
      expect(['body', 'dots', 'bang']).toContain(manner.form);
      expect(['own', 'ahead']).toContain(manner.gaze);
      for (const [gesture, weight] of manner.gestures) {
        expect(GESTURES).toContain(gesture);
        expect(weight).toBeGreaterThan(0);
      }
      if (manner.gestures.length > 0) {
        expect(manner.pause[0]).toBeGreaterThan(0);
        expect(manner.pause[1]).toBeGreaterThanOrEqual(manner.pause[0]);
      }
    }
  });

  it('draws between eight and ten expressions, two of them with arcs', () => {
    expect(LOOKS.length).toBeGreaterThanOrEqual(8);
    expect(LOOKS.length).toBeLessThanOrEqual(10);
    expect(new Set(LOOKS).size).toBe(LOOKS.length);
    for (const look of ARC_LOOKS) expect(LOOKS).toContain(look);
  });

  it('tells the states apart standing still', () => {
    // What a still picture shows: the look, the form, what goes round, and the state's own mark.
    const pictures = FACE_STATES.map((state) => {
      const manner = MANNERS[state];
      const mark = state === 'waiting' ? 'ring' : state === 'browsing' ? 'pair' : '';
      const dim = state === 'asleep' || state === 'limited';
      return JSON.stringify([
        manner.form === 'body' ? manner.look : manner.form,
        manner.loop,
        mark,
        dim,
      ]);
    });
    expect(new Set(pictures).size).toBe(FACE_STATES.length);
  });

  it('never blinks eyes that are drawn as arcs', () => {
    for (const state of FACE_STATES) {
      const manner = MANNERS[state];
      if (!ARC_LOOKS.includes(manner.look)) continue;
      expect(manner.gestures).toEqual([]);
    }
  });

  it('leaves a resting character alone most of the time', () => {
    for (const state of ['idle', 'limited'] as const) {
      expect(MANNERS[state].pause[0]).toBeGreaterThanOrEqual(15_000);
      expect(MANNERS[state].shares).toBe(true);
    }
    // Asleep, done and failed do not move at all.
    for (const state of ['asleep', 'done', 'failed'] as const) {
      expect(MANNERS[state].gestures).toEqual([]);
      expect(MANNERS[state].loop).toBeNull();
    }
  });
});

describe('gestures', () => {
  it('are short lists of steps in order that end where they began', () => {
    const roll = rolls();
    for (const id of GESTURES) {
      for (let run = 0; run < 20; run++) {
        const cues = gestureCues(id, roll);
        if (id === 'shift') {
          // The one that does not come back: the eyes rest elsewhere now, never straight ahead.
          expect(cues).toHaveLength(1);
          const step = cues[0]?.step;
          expect(step?.kind === 'gaze' && Math.abs(step.x) >= 0.45 && Math.abs(step.x) <= 1).toBe(
            true,
          );
          expect(step?.kind === 'gaze' && Math.abs(step.y) <= 1).toBe(true);
          continue;
        }
        expect(cues.length).toBeGreaterThan(1);
        for (let index = 1; index < cues.length; index++) {
          expect((cues[index]?.at ?? 0) >= (cues[index - 1]?.at ?? 0)).toBe(true);
        }
        expect(lengthOf(cues)).toBeLessThanOrEqual(3000);
        // Whatever it opened it closes: the eyes are open again, the body is down again.
        let blinking = false;
        let posed = false;
        let away = false;
        for (const { step } of cues) {
          if (step.kind === 'blink') blinking = step.on;
          if (step.kind === 'pose') posed = step.pose !== null;
          if (step.kind === 'gaze' || step.kind === 'look') away = true;
          if (step.kind === 'settle') away = false;
        }
        expect([blinking, posed, away]).toEqual([false, false, false]);
      }
    }
  });

  it('are one picture or two', () => {
    const roll = rolls();
    for (const id of GESTURES) {
      for (let run = 0; run < 20; run++) {
        expect(picturesOf(gestureCues(id, roll))).toBe(id === 'shift' ? 1 : 2);
      }
    }
  });

  it('keep a crowd at rest within one picture every fifteen seconds', () => {
    const roll = rolls();
    for (const state of ['idle', 'limited', 'listening'] as const) {
      const manner = MANNERS[state];
      let weights = 0;
      let drawn = 0;
      for (const [id, weight] of manner.gestures) {
        weights += weight;
        drawn += weight * picturesOf(gestureCues(id, roll));
      }
      const seconds = (manner.pause[0] + manner.pause[1]) / 2000;
      // However many there are, together they gesture as often as SHARE characters alone.
      // A picture after seconds of nothing costs 10 to 16 ms of a core: one every 15 s is a
      // thousandth of it.
      expect(((drawn / weights) * SHARE) / seconds).toBeLessThanOrEqual(1 / 15);
    }
  });
});

describe('a character at work', () => {
  it('asks for at most five pictures a second', () => {
    expect(BEAT_MS).toBeGreaterThanOrEqual(200);
    for (const state of ['working', 'browsing', 'thinking'] as const) {
      // Nothing of its own besides the beat.
      expect(MANNERS[state].gestures).toEqual([]);
      expect(MANNERS[state].loop).not.toBeNull();
    }
  });

  it('reads lines from left to right in jumps, and stays on a word now and then', () => {
    const roll = rolls();
    const reading = newReading(roll);
    let stayed = 0;
    // The first line starts wherever: anything is left of this.
    let before = Number.POSITIVE_INFINITY;
    let lines = 0;
    for (let beat = 0; beat < 400; beat++) {
      const steps = readSteps(reading, 'lines', roll);
      if (steps.length === 0) {
        stayed++;
        continue;
      }
      const gaze = steps.at(-1);
      if (gaze?.kind !== 'gaze') throw new Error('a beat that reads ends on a turn of the eyes');
      expect(Math.abs(gaze.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(gaze.y)).toBeLessThanOrEqual(1);
      const look = steps.length > 1 ? steps[0] : undefined;
      if (look !== undefined) {
        // A new line: back at the left, perhaps read more closely.
        expect(look.kind).toBe('look');
        expect(gaze.x).toBeLessThan(before);
        lines++;
      } else {
        expect(gaze.x).toBeGreaterThan(before);
      }
      before = gaze.x;
    }
    expect(lines).toBeGreaterThan(40);
    expect(stayed).toBeGreaterThan(80);
    expect(stayed).toBeLessThan(220);
  });

  it('looks all over a page in its browser', () => {
    const roll = rolls();
    const reading = newReading(roll);
    const seen = new Set<string>();
    for (let beat = 0; beat < 200; beat++) {
      for (const step of readSteps(reading, 'page', roll)) {
        if (step.kind !== 'gaze') throw new Error('on a page only the eyes turn');
        seen.add(`${Math.sign(step.x)} ${Math.sign(step.y)}`);
      }
    }
    expect(seen.size).toBe(4);
  });

  it('blinks once in a while, counted in beats', () => {
    const roll = rolls();
    const reading = newReading(roll);
    let since = 0;
    let blinks = 0;
    for (let beat = 0; beat < 2000; beat++) {
      since++;
      if (!blinksNow(reading, roll)) continue;
      expect(since).toBeGreaterThanOrEqual(WORK_BLINK_BEATS[0]);
      expect(since).toBeLessThanOrEqual(WORK_BLINK_BEATS[1]);
      since = 0;
      blinks++;
    }
    expect(blinks).toBeGreaterThan(40);
  });
});

describe('moments', () => {
  it('plays work arriving, a finished run, a failure and a question, and nothing else', () => {
    expect(momentBetween('idle', 'working')).toBe('listen');
    expect(momentBetween('idle', 'thinking')).toBe('listen');
    expect(momentBetween('done', 'browsing')).toBe('listen');
    expect(momentBetween('thinking', 'working')).toBeNull();
    expect(momentBetween('working', 'thinking')).toBeNull();
    expect(momentBetween('working', 'done')).toBe('cheer');
    expect(momentBetween('working', 'failed')).toBe('dismay');
    expect(momentBetween('working', 'waiting')).toBe('ask');
    expect(momentBetween('working', 'idle')).toBeNull();
    expect(momentBetween('done', 'idle')).toBeNull();
    for (const state of FACE_STATES) expect(momentBetween(state, state)).toBeNull();
  });

  it('holds the body only for as long as the moment lasts', () => {
    for (const id of MOMENTS) {
      const cues = momentCues(id);
      let held = false;
      let posed = false;
      let burst = false;
      for (const { step } of cues) {
        if (step.kind === 'hold') held = step.on;
        if (step.kind === 'pose') posed = step.pose !== null;
        if (step.kind === 'burst') burst = step.frame !== null;
      }
      expect([held, posed, burst]).toEqual([false, false, false]);
      expect(lengthOf(cues)).toBeLessThanOrEqual(1200);
    }
  });

  it('are a few held pictures, twelve a second, in order', () => {
    for (const id of MOMENTS) {
      const cues = momentCues(id);
      expect(picturesOf(cues)).toBeGreaterThanOrEqual(4);
      expect(picturesOf(cues)).toBeLessThanOrEqual(9);
      for (let index = 0; index < cues.length; index++) {
        const cue = cues[index];
        if (cue === undefined) continue;
        expect(cue.at % PICTURE_MS).toBe(0);
        expect(cue.at).toBeGreaterThanOrEqual(cues[index - 1]?.at ?? 0);
      }
    }
    // The dots of a finished run pass through each of their places once, in order.
    const frames = momentCues('cheer').flatMap(({ step }) =>
      step.kind === 'burst' && step.frame !== null ? [step.frame] : [],
    );
    expect(frames).toEqual(Array.from({ length: BURST_FRAMES }, (_, index) => index + 1));
  });
});
