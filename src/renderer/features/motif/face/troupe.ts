/**
 * One scheduler for every character on screen.
 *
 * Nothing runs between events: a character at rest is a still picture. The
 * troupe keeps one list of timed steps and one timer for the earliest of
 * them. A step is a single change (the eyes shut, the gaze moves, the dot
 * that goes round moves on): one picture, then everything is still again.
 * The page animates nothing by itself, so the times this timer fires are all
 * the pictures the characters ever ask for.
 * What costs is the number of pictures, so the troupe makes characters share
 * them: everything that loops steps on one beat, the eyes of a character at
 * work move on that beat, the characters that wait for the person swell at
 * the same moment, and a crowd at rest shares one budget of gestures.
 * Characters that are not on screen get no steps at all, and while the troupe
 * is not awake (the window hidden or in the background, motion reduced) there
 * is no list and no timer: the pose alone shows the state.
 *
 * This file knows nothing about the document. `stage.ts` gives it a clock,
 * the pointer and each character's place on screen.
 */
import {
  AIM_FULL,
  AIM_MS,
  AIM_REST_MS,
  BEAT_MS,
  BLINK_MS,
  blinksNow,
  type Cue,
  type FaceState,
  type GestureId,
  gestureCues,
  type Look,
  lengthOf,
  MANNERS,
  type Manner,
  momentBetween,
  momentCues,
  newReading,
  PICTURE_MS,
  type Reading,
  type Roll,
  readSteps,
  SHARE,
  type Step,
} from './looks';

/** The troupe's only timer: setting it replaces the one before. */
export interface Clock {
  now(): number;
  set(run: () => void, ms: number): void;
  clear(): void;
}

/** A step as a character receives it: the rest of its state is filled in. */
export type Act =
  | Exclude<Step, { kind: 'settle' | 'still' }>
  | { readonly kind: 'settle' | 'still'; readonly look: Look; readonly ahead: boolean };

/** What a character on stage can do for the troupe. */
export interface Part {
  apply(act: Act): void;
  /** Its middle on screen, in pixels; `null` when it cannot be measured. */
  place(): { readonly x: number; readonly y: number } | null;
}

export interface Traits {
  /** From 0 to 1: spreads the first gesture of each character. */
  readonly phase: number;
  /** Too small to move: it only blinks. */
  readonly tiny: boolean;
}

export interface Member {
  setState(state: FaceState): void;
  setOnScreen(on: boolean): void;
  /** The pointer is on the character: it looks back until it leaves. */
  setHovered(on: boolean): void;
  /** Plays one gesture now, whatever the state's own repertoire (the dev page shows each one). */
  perform(gesture: GestureId): void;
  leave(): void;
}

export interface TroupeStats {
  readonly members: number;
  readonly onScreen: number;
  /** Steps waiting in the list. */
  readonly pending: number;
  /** Steps carried out so far. */
  readonly steps: number;
  /** Times the timer fired so far. */
  readonly wakes: number;
  /** A timer is set. */
  readonly armed: boolean;
}

export interface Troupe {
  join(part: Part, state: FaceState, traits: Traits): Member;
  /** Awake: the window shows, is in front, and motion is allowed. */
  setAwake(awake: boolean): void;
  /** The pointer moved inside the window. */
  pointer(x: number, y: number): void;
  /** The pointer left the window. */
  pointerGone(): void;
  stats(): TroupeStats;
}

interface Actor {
  readonly part: Part;
  readonly traits: Traits;
  state: FaceState;
  onScreen: boolean;
  hovered: boolean;
  /** Its eyes are on the pointer. */
  aimed: boolean;
  /** A gesture plays until then: the pointer does not take its eyes meanwhile. */
  busyUntil: number;
  /** A moment plays until then: its steady loop waits. */
  heldUntil: number;
  /** Where its eyes are in what it reads while it works. */
  reading: Reading;
}

type Entry =
  | { readonly at: number; readonly kind: 'cue'; readonly actor: Actor; readonly step: Step }
  | { readonly at: number; readonly kind: 'next'; readonly actor: Actor }
  | { readonly at: number; readonly kind: 'chorus'; readonly state: FaceState }
  | { readonly at: number; readonly kind: 'beat' | 'aim' | 'rest' };

/** What a character too small to move may still do. */
const TINY_BLINKS: readonly FaceState[] = ['idle', 'listening', 'working', 'browsing', 'waiting'];
const TINY_PAUSE = MANNERS.idle.pause;

/** The states whose character looks back at a pointer resting on it. */
const GREETS: readonly FaceState[] = ['idle', 'waiting', 'limited', 'done'];

export function createTroupe(clock: Clock, roll: Roll): Troupe {
  const actors = new Set<Actor>();
  let queue: Entry[] = [];
  let awake = false;
  let armedFor = Number.NaN;
  let steps = 0;
  let wakes = 0;
  let frame = 0;
  let beating = false;
  /** The states whose characters gesture together and have their next time in the list. */
  const choirs = new Set<FaceState>();
  let pointerAt: { x: number; y: number; at: number } | null = null;
  let aimQueued = false;
  let restQueued = false;
  let lastAim = Number.NEGATIVE_INFINITY;

  const push = (entry: Entry): void => {
    let index = queue.length;
    while (index > 0 && (queue[index - 1] as Entry).at > entry.at) index--;
    queue.splice(index, 0, entry);
  };

  const drop = (actor: Actor): void => {
    queue = queue.filter((entry) => !('actor' in entry) || entry.actor !== actor);
  };

  const arm = (): void => {
    const head = queue[0];
    if (!awake || head === undefined) {
      if (!Number.isNaN(armedFor)) clock.clear();
      armedFor = Number.NaN;
      return;
    }
    if (head.at === armedFor) return;
    armedFor = head.at;
    clock.set(run, Math.max(0, head.at - clock.now()));
  };

  const act = (actor: Actor, step: Step): void => {
    steps++;
    if (step.kind === 'settle' || step.kind === 'still') {
      const manner = MANNERS[actor.state];
      actor.part.apply({ kind: step.kind, look: manner.look, ahead: manner.gaze === 'ahead' });
    } else {
      actor.part.apply(step);
    }
  };

  const live = (actor: Actor): boolean => awake && actor.onScreen;

  /** How many characters on screen share the budget of gestures at rest. */
  const crowd = (): number => {
    let count = 0;
    for (const actor of actors) {
      if (!actor.onScreen) continue;
      const manner = MANNERS[actor.state];
      if (manner.shares && (manner.gestures.length > 0 || actor.traits.tiny)) count++;
    }
    return count;
  };

  const pauseOf = (actor: Actor): number => {
    const manner = MANNERS[actor.state];
    const [least, most] = actor.traits.tiny ? TINY_PAUSE : manner.pause;
    const shared = manner.shares || actor.traits.tiny ? Math.max(1, crowd() / SHARE) : 1;
    return Math.round((least + (most - least) * roll()) * shared);
  };

  /** What a character does by itself; those that gesture together have nothing of their own. */
  const repertoire = (actor: Actor, manner: Manner): readonly (readonly [GestureId, number])[] => {
    if (actor.traits.tiny) return TINY_BLINKS.includes(actor.state) ? [['blink', 1]] : [];
    return manner.chorus ? [] : manner.gestures;
  };

  const choose = (items: readonly (readonly [GestureId, number])[]): GestureId => {
    let total = 0;
    for (const [, weight] of items) total += weight;
    let at = roll() * total;
    for (const [id, weight] of items) {
      at -= weight;
      if (at < 0) return id;
    }
    return (items[items.length - 1] as readonly [GestureId, number])[0];
  };

  /** Queues the cues from `now`; the ones due at once are carried out at once. */
  const play = (actor: Actor, cues: readonly Cue[], now: number): number => {
    for (const cue of cues) {
      if (cue.at <= 0) act(actor, cue.step);
      else push({ at: now + cue.at, kind: 'cue', actor, step: cue.step });
    }
    const length = lengthOf(cues);
    actor.busyUntil = now + length;
    return length;
  };

  const plan = (actor: Actor, now: number): void => {
    const manner = MANNERS[actor.state];
    const items = repertoire(actor, manner);
    if (items.length === 0 || actor.hovered) return;
    let id = choose(items);
    // While its eyes are on the pointer it does not look away by itself.
    if (actor.aimed && id === 'shift') id = 'blink';
    const length = play(actor, gestureCues(id, roll), now);
    push({ at: now + length + pauseOf(actor), kind: 'next', actor });
  };

  const later = (actor: Actor, now: number, after: number, share: number): void => {
    const manner = MANNERS[actor.state];
    if (repertoire(actor, manner).length === 0) return;
    push({ at: now + after + Math.round(pauseOf(actor) * share), kind: 'next', actor });
  };

  const loops = (actor: Actor): boolean =>
    actor.onScreen && !actor.traits.tiny && MANNERS[actor.state].loop !== null;

  const syncBeat = (now: number): void => {
    if (beating || !awake) return;
    for (const actor of actors) {
      if (!loops(actor)) continue;
      beating = true;
      push({ at: now + BEAT_MS, kind: 'beat' });
      return;
    }
  };

  const sings = (actor: Actor): boolean =>
    actor.onScreen && !actor.traits.tiny && MANNERS[actor.state].chorus;

  const chorusPause = (state: FaceState): number => {
    const [least, most] = MANNERS[state].pause;
    return Math.round(least + (most - least) * roll());
  };

  /** Every state that gestures together and has a character on screen gets its next time. */
  const syncChorus = (now: number): void => {
    if (!awake) return;
    for (const actor of actors) {
      if (!sings(actor) || choirs.has(actor.state)) continue;
      choirs.add(actor.state);
      push({ at: now + chorusPause(actor.state), kind: 'chorus', state: actor.state });
    }
  };

  const aim = (now: number): void => {
    lastAim = now;
    if (pointerAt === null) return;
    for (const actor of actors) {
      if (!actor.onScreen || actor.traits.tiny || actor.hovered) continue;
      if (!MANNERS[actor.state].follows || now < actor.busyUntil) continue;
      const place = actor.part.place();
      if (place === null) continue;
      const dx = pointerAt.x - place.x;
      const dy = pointerAt.y - place.y;
      const far = Math.hypot(dx, dy);
      const pull = far === 0 ? 0 : Math.min(1, far / AIM_FULL) / far;
      actor.aimed = true;
      act(actor, { kind: 'gaze', x: dx * pull, y: dy * pull });
    }
  };

  const rest = (): void => {
    pointerAt = null;
    for (const actor of actors) {
      if (!actor.aimed) continue;
      actor.aimed = false;
      if (actor.onScreen && !actor.hovered) act(actor, { kind: 'settle' });
    }
  };

  function run(): void {
    armedFor = Number.NaN;
    wakes++;
    const now = clock.now();
    while (queue.length > 0 && (queue[0] as Entry).at <= now) {
      const entry = queue.shift() as Entry;
      switch (entry.kind) {
        case 'cue':
          act(entry.actor, entry.step);
          break;
        case 'next':
          plan(entry.actor, now);
          break;
        case 'chorus': {
          // One gesture, the same for all of them, in the same picture.
          const cues = gestureCues(choose(MANNERS[entry.state].gestures), roll);
          let any = false;
          for (const actor of actors) {
            if (!sings(actor) || actor.state !== entry.state) continue;
            any = true;
            if (!actor.hovered && now >= actor.heldUntil) play(actor, cues, now);
          }
          if (any) {
            push({
              at: now + lengthOf(cues) + chorusPause(entry.state),
              kind: 'chorus',
              state: entry.state,
            });
          } else {
            choirs.delete(entry.state);
          }
          break;
        }
        case 'beat': {
          frame++;
          beating = false;
          for (const actor of actors) {
            if (!loops(actor)) continue;
            beating = true;
            if (now < actor.heldUntil) continue;
            act(actor, { kind: 'beat', frame });
            // The eyes move in the picture the beat draws anyway.
            const eyes = MANNERS[actor.state].eyes;
            if (eyes === null) continue;
            for (const step of readSteps(actor.reading, eyes, roll)) act(actor, step);
            if (blinksNow(actor.reading, roll)) {
              act(actor, { kind: 'blink', on: true });
              push({
                at: now + BLINK_MS,
                kind: 'cue',
                actor,
                step: { kind: 'blink', on: false },
              });
            }
          }
          // Keep the cadence; after a stall, start it again from now.
          if (beating) {
            push({
              at: entry.at + BEAT_MS < now ? now + BEAT_MS : entry.at + BEAT_MS,
              kind: 'beat',
            });
          }
          break;
        }
        case 'aim':
          aimQueued = false;
          aim(now);
          break;
        case 'rest':
          restQueued = false;
          if (pointerAt !== null && now - pointerAt.at < AIM_REST_MS) {
            restQueued = true;
            push({ at: pointerAt.at + AIM_REST_MS, kind: 'rest' });
          } else {
            rest();
          }
          break;
      }
    }
    arm();
  }

  const still = (actor: Actor): void => {
    drop(actor);
    actor.aimed = false;
    actor.busyUntil = 0;
    actor.heldUntil = 0;
    actor.reading = newReading(roll);
    act(actor, { kind: 'still' });
  };

  return {
    join(part, state, traits) {
      const actor: Actor = {
        part,
        traits,
        state,
        onScreen: false,
        hovered: false,
        aimed: false,
        busyUntil: 0,
        heldUntil: 0,
        reading: newReading(roll),
      };
      actors.add(actor);
      return {
        setState(next) {
          if (next === actor.state) return;
          const from = actor.state;
          actor.state = next;
          actor.hovered = false;
          still(actor);
          if (live(actor)) {
            const now = clock.now();
            const moment = actor.traits.tiny ? null : momentBetween(from, next);
            const length = moment === null ? 0 : play(actor, momentCues(moment), now);
            actor.heldUntil = now + length;
            later(actor, now, length, 0.3 + 0.7 * roll());
            syncBeat(now);
            syncChorus(now);
          }
          arm();
        },
        setOnScreen(on) {
          if (on === actor.onScreen) return;
          actor.onScreen = on;
          if (!on) {
            actor.hovered = false;
            still(actor);
          } else if (awake) {
            const now = clock.now();
            later(actor, now, 0, 0.15 + 0.85 * actor.traits.phase);
            syncBeat(now);
            syncChorus(now);
          }
          arm();
        },
        setHovered(on) {
          if (on === actor.hovered || !live(actor) || actor.traits.tiny) return;
          if (on && !GREETS.includes(actor.state)) return;
          const now = clock.now();
          drop(actor);
          actor.hovered = on;
          actor.aimed = false;
          if (on) {
            // A blink, then it looks straight back, alert.
            const look: Look = MANNERS[actor.state].look === 'glad' ? 'glad' : 'keen';
            play(
              actor,
              [
                { at: 0, step: { kind: 'blink', on: true } },
                { at: 0, step: { kind: 'gaze', x: 0, y: 0 } },
                { at: BLINK_MS, step: { kind: 'blink', on: false } },
                { at: BLINK_MS, step: { kind: 'look', look } },
                { at: BLINK_MS, step: { kind: 'pose', pose: 'perk' } },
                { at: BLINK_MS + 3 * PICTURE_MS, step: { kind: 'pose', pose: 'perk', go: 0.45 } },
                { at: BLINK_MS + 4 * PICTURE_MS, step: { kind: 'pose', pose: null } },
              ],
              now,
            );
          } else {
            act(actor, { kind: 'still' });
            actor.busyUntil = 0;
            later(actor, now, 0, 0.5 + 0.5 * roll());
          }
          arm();
        },
        perform(gesture) {
          if (!live(actor) || actor.traits.tiny) return;
          const now = clock.now();
          still(actor);
          const length = play(actor, gestureCues(gesture, roll), now);
          later(actor, now, length, 1);
          arm();
        },
        leave() {
          drop(actor);
          actors.delete(actor);
          arm();
        },
      };
    },

    setAwake(next) {
      if (next === awake) return;
      awake = next;
      queue = [];
      beating = false;
      choirs.clear();
      aimQueued = false;
      restQueued = false;
      pointerAt = null;
      const now = clock.now();
      for (const actor of actors) {
        actor.hovered = false;
        actor.aimed = false;
        actor.busyUntil = 0;
        actor.heldUntil = 0;
        // Nothing stays frozen in the middle of a gesture.
        if (actor.onScreen || !next) act(actor, { kind: 'still' });
        if (next && actor.onScreen) later(actor, now, 0, 0.15 + 0.85 * actor.traits.phase);
      }
      if (next) {
        syncBeat(now);
        syncChorus(now);
      }
      arm();
    },

    pointer(x, y) {
      if (!awake) return;
      let follows = false;
      for (const actor of actors) {
        if (actor.onScreen && !actor.traits.tiny && MANNERS[actor.state].follows) {
          follows = true;
          break;
        }
      }
      if (!follows) return;
      const now = clock.now();
      pointerAt = { x, y, at: now };
      if (!aimQueued) {
        aimQueued = true;
        push({ at: Math.max(now, lastAim + AIM_MS), kind: 'aim' });
      }
      if (!restQueued) {
        restQueued = true;
        push({ at: now + AIM_REST_MS, kind: 'rest' });
      }
      arm();
    },

    pointerGone() {
      if (pointerAt === null) return;
      pointerAt = { ...pointerAt, at: clock.now() - AIM_REST_MS };
      queue = queue.filter((entry) => entry.kind !== 'rest' && entry.kind !== 'aim');
      aimQueued = false;
      restQueued = true;
      push({ at: clock.now() + 300, kind: 'rest' });
      arm();
    },

    stats() {
      let onScreen = 0;
      for (const actor of actors) if (actor.onScreen) onScreen++;
      return {
        members: actors.size,
        onScreen,
        pending: queue.length,
        steps,
        wakes,
        armed: !Number.isNaN(armedFor),
      };
    },
  };
}
