import { describe, expect, it } from 'vitest';
import { AIM_MS, AIM_REST_MS, BEAT_MS, type FaceState } from './looks';
import { type Act, type Clock, createTroupe, type Member, type Troupe } from './troupe';

/** A clock the test moves by hand: one timer, like the real one. */
function handClock() {
  let now = 0;
  let timer: { at: number; run: () => void } | null = null;
  const clock: Clock = {
    now: () => now,
    set(run, ms) {
      timer = { at: now + ms, run };
    },
    clear() {
      timer = null;
    },
  };
  return {
    clock,
    armed: () => timer !== null,
    advance(ms: number) {
      const end = now + ms;
      while (timer !== null && timer.at <= end) {
        const due = timer;
        timer = null;
        now = Math.max(now, due.at);
        due.run();
      }
      now = end;
    },
  };
}

/** Rolls that are the same every run. */
function rolls(): () => number {
  let state = 0x2545f491;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 100000) / 100000;
  };
}

interface Cast {
  readonly member: Member;
  readonly acts: Act[];
}

function setup() {
  const hand = handClock();
  const troupe = createTroupe(hand.clock, rolls());
  const join = (
    state: FaceState,
    at: { x: number; y: number } = { x: 100, y: 100 },
    tiny = false,
  ): Cast => {
    const acts: Act[] = [];
    const member = troupe.join({ apply: (act) => acts.push(act), place: () => at }, state, {
      phase: 0.5,
      tiny,
    });
    return { member, acts };
  };
  return { ...hand, troupe, join };
}

const kinds = (acts: readonly Act[]): string[] => acts.map((act) => act.kind);
const count = (acts: readonly Act[], kind: Act['kind']): number =>
  acts.filter((act) => act.kind === kind).length;

function idleFor(troupe: Troupe, advance: (ms: number) => void, casts: readonly Cast[]): number {
  troupe.setAwake(true);
  for (const cast of casts) cast.member.setOnScreen(true);
  advance(10 * 60_000);
  let blinks = 0;
  for (const cast of casts) {
    blinks += cast.acts.filter((act) => act.kind === 'blink' && act.on).length;
  }
  return blinks / casts.length;
}

describe('the troupe', () => {
  it('fires nothing while no character is on screen', () => {
    const { troupe, join, armed, advance } = setup();
    const casts = [join('idle'), join('working'), join('thinking'), join('waiting')];
    troupe.setAwake(true);
    troupe.pointer(300, 300);
    advance(5 * 60_000);
    expect(armed()).toBe(false);
    expect(troupe.stats()).toMatchObject({ members: 4, onScreen: 0, pending: 0, wakes: 0 });
    for (const cast of casts) expect(cast.acts).toEqual([]);
  });

  it('keeps no timer while it is not awake, and only sets the still pose', () => {
    const { troupe, join, armed, advance } = setup();
    const cast = join('idle');
    cast.member.setOnScreen(true);
    cast.member.setState('working');
    cast.member.setState('done');
    troupe.pointer(300, 300);
    advance(5 * 60_000);
    expect(armed()).toBe(false);
    expect(troupe.stats().wakes).toBe(0);
    expect(new Set(kinds(cast.acts))).toEqual(new Set(['still']));
  });

  it('gives a resting character a gesture now and then and leaves it open-eyed', () => {
    const { troupe, join, advance } = setup();
    const cast = join('idle');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    advance(20 * 60_000);
    const shut = cast.acts.filter((act) => act.kind === 'blink' && act.on).length;
    const opened = cast.acts.filter((act) => act.kind === 'blink' && !act.on).length;
    const shifted = cast.acts.filter((act) => act.kind === 'gaze').length;
    expect(shut).toBeGreaterThan(8);
    expect(shut).toBeLessThan(40);
    expect(opened).toBe(shut);
    expect(shifted).toBeGreaterThan(15);
    // Between gestures the timer sleeps for twenty seconds or so, and each wake is one picture:
    // one when the eyes find another place, two for a blink.
    expect(troupe.stats().wakes).toBe(shifted + shut * 2);
    expect(troupe.stats().wakes).toBeLessThan(20 * 5);
  });

  it('stops at once when the character leaves the screen', () => {
    const { troupe, join, armed, advance } = setup();
    const cast = join('working');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    advance(3000);
    expect(count(cast.acts, 'beat')).toBeGreaterThanOrEqual(8);
    cast.member.setOnScreen(false);
    expect(cast.acts.at(-1)?.kind).toBe('still');
    const before = cast.acts.length;
    advance(60_000);
    expect(cast.acts.length).toBe(before);
    expect(armed()).toBe(false);
    expect(troupe.stats().pending).toBe(0);
  });

  it('goes still when the window hides and starts again when it shows', () => {
    const { troupe, join, armed, advance } = setup();
    const cast = join('idle');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    advance(20_000);
    troupe.setAwake(false);
    expect(cast.acts.at(-1)?.kind).toBe('still');
    expect(armed()).toBe(false);
    const before = cast.acts.length;
    advance(60_000);
    expect(cast.acts.length).toBe(before);
    troupe.setAwake(true);
    advance(60_000);
    expect(cast.acts.length).toBeGreaterThan(before + 2);
  });

  it('shares one budget of gestures among a crowd at rest', () => {
    const alone = setup();
    const one = idleFor(alone.troupe, alone.advance, [alone.join('idle')]);
    const many = setup();
    const ten = idleFor(
      many.troupe,
      many.advance,
      Array.from({ length: 10 }, () => many.join('idle')),
    );
    // Ten characters together gesture a few times as often as one alone, not ten times.
    expect(ten).toBeLessThan(one / 3);
    expect(ten * 10).toBeLessThan(one * 3);
  });

  it('plays work arriving, then steps the loop on its slow beat', () => {
    const { troupe, join, advance } = setup();
    const cast = join('idle');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    cast.acts.length = 0;
    cast.member.setState('working');
    // The moment starts before the next paint: the body is held from the first step.
    expect(cast.acts[0]).toMatchObject({ kind: 'still' });
    expect(cast.acts).toContainEqual({ kind: 'hold', on: true });
    expect(cast.acts).toContainEqual({ kind: 'pose', pose: 'perk', go: 0.6 });
    expect(count(cast.acts, 'beat')).toBe(0);
    advance(700);
    expect(count(cast.acts, 'beat')).toBe(0);
    advance(100);
    expect(cast.acts).toContainEqual({ kind: 'hold', on: false });
    cast.acts.length = 0;
    advance(BEAT_MS * 24);
    expect(count(cast.acts, 'beat')).toBeGreaterThanOrEqual(23);
    expect(count(cast.acts, 'beat')).toBeLessThanOrEqual(25);
    // Reading: the eyes move from stop to stop.
    expect(count(cast.acts, 'gaze')).toBeGreaterThan(8);
  });

  it('moves the eyes of a character at work in the picture of the beat, never between', () => {
    const { troupe, join, advance } = setup();
    const cast = join('working');
    const other = join('browsing');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    other.member.setOnScreen(true);
    advance(1000);
    cast.acts.length = 0;
    other.acts.length = 0;
    const wakes = troupe.stats().wakes;
    advance(60_000);
    const beats = count(cast.acts, 'beat');
    expect(Math.abs(beats - 60_000 / BEAT_MS)).toBeLessThanOrEqual(1);
    // Fewer than four pictures a second.
    expect(beats).toBeLessThan(240);
    // Two characters step on the same beat.
    expect(count(other.acts, 'beat')).toBe(beats);
    expect(cast.acts.filter((act) => act.kind === 'gaze').length).toBeGreaterThan(beats / 3);
    // The only pictures besides the beats: the eyes opening after each blink.
    const blinks = [cast, other].reduce(
      (sum, one) => sum + one.acts.filter((act) => act.kind === 'blink' && !act.on).length,
      0,
    );
    expect(blinks).toBeGreaterThan(4);
    expect(troupe.stats().wakes - wakes).toBeLessThanOrEqual(beats + blinks);
  });

  it('makes the characters that wait swell at the same moment', () => {
    const { troupe, join, advance } = setup();
    const casts = [join('waiting'), join('waiting'), join('waiting')];
    troupe.setAwake(true);
    for (const cast of casts) cast.member.setOnScreen(true);
    for (const cast of casts) cast.acts.length = 0;
    const wakes = troupe.stats().wakes;
    advance(60_000);
    const swells = casts.map(
      (cast) => cast.acts.filter((act) => act.kind === 'pose' && act.pose === 'swell').length,
    );
    expect(swells[0]).toBeGreaterThanOrEqual(5);
    expect(swells[0]).toBeLessThanOrEqual(9);
    expect(new Set(swells).size).toBe(1);
    // Three of them cost the pictures of one: up and down.
    expect(troupe.stats().wakes - wakes).toBe((swells[0] ?? 0) * 2);
    // The last one leaves: nothing is left to wake for.
    for (const cast of casts) cast.member.setState('idle');
    for (const cast of casts) cast.member.setOnScreen(false);
    advance(60_000);
    expect(troupe.stats().pending).toBe(0);
  });

  it('ends the loop with the work', () => {
    const { troupe, join, advance } = setup();
    const cast = join('working');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    advance(2000);
    cast.member.setState('done');
    expect(cast.acts).toContainEqual({ kind: 'burst', frame: 1 });
    advance(1000);
    expect(cast.acts).toContainEqual({ kind: 'burst', frame: 7 });
    expect(cast.acts.at(-1)).toEqual({ kind: 'burst', frame: null });
    cast.acts.length = 0;
    advance(5 * 60_000);
    // Done rests: nothing moves until something happens.
    expect(cast.acts).toEqual([]);
    expect(troupe.stats().pending).toBe(0);
  });

  it('gives way to the mark only after the moment of dismay', () => {
    const { troupe, join, advance } = setup();
    const cast = join('working');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    advance(500);
    cast.acts.length = 0;
    cast.member.setState('failed');
    expect(cast.acts).toContainEqual({ kind: 'hold', on: true });
    expect(cast.acts).not.toContainEqual({ kind: 'hold', on: false });
    advance(700);
    expect(cast.acts).toContainEqual({ kind: 'hold', on: false });
    cast.acts.length = 0;
    advance(60_000);
    expect(cast.acts).toEqual([]);
  });

  it('turns resting eyes to the pointer a few times a second, then lets them rest', () => {
    const { troupe, join, advance } = setup();
    const cast = join('idle', { x: 100, y: 100 });
    const busy = join('working', { x: 100, y: 300 });
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    busy.member.setOnScreen(true);
    cast.acts.length = 0;
    busy.acts.length = 0;
    // A second of pointer moves, one every eight milliseconds, to the right of the character.
    for (let moved = 0; moved < 125; moved++) {
      troupe.pointer(400 + moved, 100);
      advance(8);
    }
    const aimed = cast.acts.filter((act) => act.kind === 'gaze');
    expect(aimed.length).toBeGreaterThanOrEqual(4);
    expect(aimed.length).toBeLessThanOrEqual(Math.ceil(1000 / AIM_MS) + 1);
    for (const act of aimed) {
      expect(act.kind === 'gaze' && act.x).toBeCloseTo(1, 5);
      expect(act.kind === 'gaze' && Math.abs(act.y)).toBeLessThan(0.01);
    }
    // A working character keeps its eyes on its work: they move only with its beat.
    for (const [index, act] of busy.acts.entries()) {
      if (act.kind !== 'gaze') continue;
      const before = busy.acts.slice(0, index).findLast((other) => other.kind !== 'look');
      expect(before?.kind).toBe('beat');
    }
    // The pointer stops: after a while the eyes go back to where they rest.
    cast.acts.length = 0;
    advance(AIM_REST_MS + 200);
    expect(kinds(cast.acts)).toContain('settle');
    const settled = cast.acts.length;
    troupe.pointerGone();
    advance(1000);
    expect(count(cast.acts.slice(settled), 'gaze')).toBe(0);
  });

  it('ignores the pointer when nobody would look', () => {
    const { troupe, join, armed, advance } = setup();
    const cast = join('asleep');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    cast.acts.length = 0;
    troupe.pointer(10, 10);
    advance(10_000);
    expect(cast.acts).toEqual([]);
    expect(armed()).toBe(false);
  });

  it('looks back at a pointer resting on it, and lets go when it leaves', () => {
    const { troupe, join, advance } = setup();
    const cast = join('idle');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    cast.acts.length = 0;
    cast.member.setHovered(true);
    advance(600);
    expect(cast.acts).toContainEqual({ kind: 'look', look: 'keen' });
    expect(cast.acts).toContainEqual({ kind: 'gaze', x: 0, y: 0 });
    const held = cast.acts.length;
    advance(30_000);
    // It holds the look for as long as the pointer stays.
    expect(cast.acts.length).toBe(held);
    cast.member.setHovered(false);
    expect(cast.acts.at(-1)?.kind).toBe('still');
    advance(60_000);
    expect(cast.acts.length).toBeGreaterThan(held + 2);
  });

  it('lets a character too small to move only blink', () => {
    const { troupe, join, advance } = setup();
    const idle = join('idle', { x: 0, y: 0 }, true);
    const working = join('working', { x: 0, y: 0 }, true);
    troupe.setAwake(true);
    idle.member.setOnScreen(true);
    working.member.setOnScreen(true);
    troupe.pointer(500, 500);
    advance(60_000);
    idle.member.setState('working');
    advance(60_000);
    for (const cast of [idle, working]) {
      expect(count(cast.acts, 'blink')).toBeGreaterThan(2);
      expect(kinds(cast.acts).filter((kind) => kind !== 'blink' && kind !== 'still')).toEqual([]);
    }
  });

  it('forgets a character that leaves', () => {
    const { troupe, join, armed, advance } = setup();
    const cast = join('working');
    troupe.setAwake(true);
    cast.member.setOnScreen(true);
    advance(1000);
    cast.member.leave();
    const before = cast.acts.length;
    advance(60_000);
    expect(cast.acts.length).toBe(before);
    expect(troupe.stats()).toMatchObject({ members: 0, pending: 0 });
    expect(armed()).toBe(false);
  });
});
