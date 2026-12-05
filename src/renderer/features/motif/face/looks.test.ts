import { describe, expect, it } from 'vitest';
import {
  ARC_LOOKS,
  FACE_STATES,
  type GestureId,
  gestureCues,
  LOOKS,
  lengthOf,
  MANNERS,
  type MomentId,
  momentBetween,
  momentCues,
} from './looks';

const GESTURES: readonly GestureId[] = [
  'blink',
  'twice',
  'glance',
  'regard',
  'read',
  'scan',
  'swell',
  'nod',
];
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
      expect(MANNERS[state].pause[0]).toBeGreaterThanOrEqual(3000);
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
        const cues = gestureCues(id, 'soft', roll);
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

  it('reads in jumps and glances with ease', () => {
    const roll = rolls();
    const read = gestureCues('read', 'open', roll).filter(({ step }) => step.kind === 'gaze');
    expect(read.length).toBeGreaterThanOrEqual(3);
    for (const { step } of read) expect(step.kind === 'gaze' && step.jump).toBe(true);
    const glance = gestureCues('glance', 'soft', roll).filter(({ step }) => step.kind === 'gaze');
    for (const { step } of glance) expect(step.kind === 'gaze' && step.jump).not.toBe(true);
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
        if (step.kind === 'burst') burst = step.on;
      }
      expect([held, posed, burst]).toEqual([false, false, false]);
      expect(lengthOf(cues)).toBeLessThanOrEqual(1200);
    }
  });
});
