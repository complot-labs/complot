/**
 * What a character can express and how each state of an agent uses it.
 *
 * A look is a shape of the two eyes. A state has a look to rest on, a form
 * (the body, or what the body gives way to), and a small repertoire of
 * gestures that the troupe plays now and then. A gesture is a short list of
 * timed steps; a step is one change the face applies at once and lets a
 * transition carry. Nothing here touches the document.
 */

/** The states a character shows. `listening` is the moment work arrives; it is also shown as a pose. */
export const FACE_STATES = [
  'idle',
  'listening',
  'thinking',
  'working',
  'browsing',
  'waiting',
  'done',
  'failed',
  'asleep',
  'limited',
] as const;
export type FaceState = (typeof FACE_STATES)[number];

/**
 * The eyes' expressions. The first eight turn, stretch and part the two
 * strokes; the last two swap them for arcs.
 */
export const LOOKS = [
  /** At ease: upright, slanting a little into wherever they look. */
  'soft',
  /** Attentive: upright. */
  'open',
  /** Surprised: upright, tall and a little apart. */
  'wide',
  /** Alert: leaning in, lifted. */
  'keen',
  /** Concentrating: narrowed, the tops a little apart. */
  'focus',
  /** Patient: two level dashes. */
  'flat',
  /** Troubled: two strokes sloping down and outward, lifted. */
  'worry',
  /** Heavy: two low dashes that sag outward. */
  'drowsy',
  /** Pleased: two arches. */
  'glad',
  /** Shut: two sagging lines. */
  'shut',
] as const;
export type Look = (typeof LOOKS)[number];

/** Looks drawn with arcs instead of the two strokes. */
export const ARC_LOOKS: readonly Look[] = ['glad', 'shut'];

/** What stands where the body stands. */
export type Form = 'body' | 'dots' | 'bang';

/** A passing posture of the whole character. */
export type Pose = 'perk' | 'hop' | 'swell' | 'sink';

export type Step =
  | { readonly kind: 'look'; readonly look: Look }
  | { readonly kind: 'blink'; readonly on: boolean }
  /** Turn the eyes: each axis from −1 to 1 of their reach. `jump` moves them without easing. */
  | { readonly kind: 'gaze'; readonly x: number; readonly y: number; readonly jump?: boolean }
  /** Eyes back to where the state rests them, in the state's look. */
  | { readonly kind: 'settle' }
  | { readonly kind: 'pose'; readonly pose: Pose | null }
  /** Keep the body while a moment plays, though the state's form is another. */
  | { readonly kind: 'hold'; readonly on: boolean }
  | { readonly kind: 'burst'; readonly on: boolean }
  /** One step of a steady loop: the satellite moves on, the next dot lights. */
  | { readonly kind: 'beat'; readonly frame: number }
  /** Everything back to the still pose of the state. */
  | { readonly kind: 'still' };

export interface Cue {
  /** Milliseconds from the start of the gesture. */
  readonly at: number;
  readonly step: Step;
}

export type GestureId = 'blink' | 'twice' | 'glance' | 'regard' | 'read' | 'scan' | 'swell' | 'nod';

export interface Manner {
  readonly look: Look;
  readonly form: Form;
  /** Where the eyes rest: the character's own corner, or straight out at the person. */
  readonly gaze: 'own' | 'ahead';
  /** The eyes turn to the pointer while it moves inside the window. */
  readonly follows: boolean;
  /** Weighted repertoire; empty: the state stands still. */
  readonly gestures: readonly (readonly [GestureId, number])[];
  /** Milliseconds between two gestures of a character alone on screen. */
  readonly pause: readonly [least: number, most: number];
  /** A crowd of these shares one budget of gestures: each waits longer the more there are. */
  readonly shares: boolean;
  /** Steady stepped motion while the state lasts. */
  readonly loop: 'orbit' | 'dots' | null;
}

export const MANNERS: Readonly<Record<FaceState, Manner>> = {
  idle: {
    look: 'soft',
    form: 'body',
    gaze: 'own',
    follows: true,
    gestures: [
      ['blink', 6],
      ['twice', 1],
      ['glance', 2],
      ['regard', 1],
    ],
    pause: [3200, 7400],
    shares: true,
    loop: null,
  },
  listening: {
    look: 'wide',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [['blink', 1]],
    pause: [2600, 4200],
    shares: false,
    loop: null,
  },
  thinking: {
    look: 'open',
    form: 'dots',
    gaze: 'own',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    loop: 'dots',
  },
  working: {
    look: 'open',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [
      ['read', 7],
      ['blink', 1],
    ],
    pause: [260, 900],
    shares: false,
    loop: 'orbit',
  },
  browsing: {
    look: 'wide',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [
      ['scan', 7],
      ['blink', 1],
    ],
    pause: [240, 800],
    shares: false,
    loop: 'orbit',
  },
  waiting: {
    look: 'flat',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [['swell', 1]],
    pause: [3600, 5600],
    shares: false,
    loop: null,
  },
  done: {
    look: 'glad',
    form: 'body',
    gaze: 'own',
    follows: true,
    gestures: [],
    pause: [0, 0],
    shares: true,
    loop: null,
  },
  failed: {
    look: 'worry',
    form: 'bang',
    gaze: 'ahead',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    loop: null,
  },
  asleep: {
    look: 'shut',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    loop: null,
  },
  limited: {
    look: 'drowsy',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [['nod', 1]],
    pause: [6200, 11000],
    shares: true,
    loop: null,
  },
};

// ------------------------------------------------------------------ timing

/** How long the eyes stay shut in a blink. */
export const BLINK_MS = 110;
/** One step of a steady loop: twelve a second. */
export const BEAT_MS = 84;
/** The satellite goes round in this many steps. */
export const ORBIT_STEPS = 24;
/** The thinking dots move on every this many beats. */
export const DOTS_EVERY = 4;
/** The eyes follow the pointer at most this often. */
export const AIM_MS = 150;
/** The pointer has stopped: the eyes go back to their rest after this long. */
export const AIM_REST_MS = 2400;
/** The pointer this far away, in pixels, turns the eyes all the way. */
export const AIM_FULL = 180;
/** In a crowd, about this many characters gesture as often as one alone would. */
export const SHARE = 2;

/** A source of numbers in [0, 1). */
export type Roll = () => number;

const span = (roll: Roll, least: number, most: number): number =>
  Math.round(least + (most - least) * roll());

/** The timed steps of one gesture, and how long it lasts. */
export function gestureCues(id: GestureId, look: Look, roll: Roll): readonly Cue[] {
  const settle: Step = { kind: 'settle' };
  switch (id) {
    case 'blink':
      return [
        { at: 0, step: { kind: 'blink', on: true } },
        { at: BLINK_MS, step: { kind: 'blink', on: false } },
      ];
    case 'twice':
      return [
        { at: 0, step: { kind: 'blink', on: true } },
        { at: BLINK_MS, step: { kind: 'blink', on: false } },
        { at: BLINK_MS + 170, step: { kind: 'blink', on: true } },
        { at: BLINK_MS * 2 + 170, step: { kind: 'blink', on: false } },
      ];
    case 'glance': {
      // Somewhere else for a moment, then back.
      const side = roll() < 0.5 ? -1 : 1;
      return [
        { at: 0, step: { kind: 'look', look: 'open' } },
        { at: 0, step: { kind: 'gaze', x: side * (0.6 + 0.4 * roll()), y: -0.3 + 0.8 * roll() } },
        { at: span(roll, 900, 1900), step: settle },
      ];
    }
    case 'regard': {
      // Straight at the person, alert, then away again.
      const until = span(roll, 1100, 1700);
      return [
        { at: 0, step: { kind: 'look', look: 'keen' } },
        { at: 0, step: { kind: 'gaze', x: 0, y: 0 } },
        { at: until - 260, step: { kind: 'blink', on: true } },
        { at: until - 260 + BLINK_MS, step: { kind: 'blink', on: false } },
        { at: until, step: settle },
      ];
    }
    case 'read': {
      // A line read in a few stops, left to right, then the eyes come back.
      const stops = 3 + Math.floor(roll() * 3);
      const drop = -0.1 + 0.5 * roll();
      const cues: Cue[] = [{ at: 0, step: { kind: 'look', look: roll() < 0.6 ? 'focus' : look } }];
      let at = 0;
      for (let stop = 0; stop < stops; stop++) {
        cues.push({
          at,
          step: { kind: 'gaze', x: -0.8 + (1.6 * stop) / (stops - 1), y: drop, jump: true },
        });
        at += span(roll, 260, 440);
      }
      cues.push({ at, step: settle });
      return cues;
    }
    case 'scan': {
      // A page looked over: wider, up and down as well.
      const stops = 3 + Math.floor(roll() * 3);
      const cues: Cue[] = [{ at: 0, step: { kind: 'look', look: roll() < 0.5 ? 'open' : look } }];
      let at = 0;
      for (let stop = 0; stop < stops; stop++) {
        cues.push({
          at,
          step: { kind: 'gaze', x: -1 + 2 * roll(), y: -1 + 2 * roll(), jump: true },
        });
        at += span(roll, 300, 520);
      }
      cues.push({ at, step: settle });
      return cues;
    }
    case 'swell':
      // It lifts its eyes to the person and swells once.
      return [
        { at: 0, step: { kind: 'look', look: 'open' } },
        { at: 0, step: { kind: 'pose', pose: 'swell' } },
        { at: 460, step: { kind: 'pose', pose: null } },
        { at: 1300, step: settle },
      ];
    case 'nod':
      // The eyes fall shut, slowly, and come half open again.
      return [
        { at: 0, step: { kind: 'blink', on: true } },
        { at: 900, step: { kind: 'blink', on: false } },
      ];
  }
}

/** A moment played once when the state changes. */
export type MomentId = 'listen' | 'cheer' | 'dismay' | 'ask';

const RESTFUL: readonly FaceState[] = ['idle', 'done', 'asleep', 'limited', 'waiting', 'failed'];
const AT_WORK: readonly FaceState[] = ['working', 'browsing', 'thinking'];

/** The moment that leads from one state into the next, when there is one. */
export function momentBetween(from: FaceState, to: FaceState): MomentId | null {
  if (from === to) return null;
  if (to === 'done') return 'cheer';
  if (to === 'failed') return 'dismay';
  if (to === 'waiting') return 'ask';
  if (AT_WORK.includes(to) && RESTFUL.includes(from)) return 'listen';
  return null;
}

export function momentCues(id: MomentId): readonly Cue[] {
  switch (id) {
    case 'listen':
      // Work arrives: the eyes widen, a small perk upward, then it settles into the work.
      return [
        { at: 0, step: { kind: 'hold', on: true } },
        { at: 0, step: { kind: 'look', look: 'wide' } },
        { at: 0, step: { kind: 'gaze', x: 0, y: -0.5 } },
        { at: 0, step: { kind: 'pose', pose: 'perk' } },
        { at: 340, step: { kind: 'look', look: 'keen' } },
        { at: 520, step: { kind: 'pose', pose: null } },
        { at: 760, step: { kind: 'hold', on: false } },
        { at: 760, step: { kind: 'settle' } },
      ];
    case 'cheer':
      // Finished: a hop, and the app's dots fly off.
      return [
        { at: 0, step: { kind: 'pose', pose: 'hop' } },
        { at: 0, step: { kind: 'burst', on: true } },
        { at: 190, step: { kind: 'pose', pose: null } },
        { at: 760, step: { kind: 'burst', on: false } },
      ];
    case 'dismay':
      // Something broke: troubled eyes, it sinks, then gives way to the mark.
      return [
        { at: 0, step: { kind: 'hold', on: true } },
        { at: 0, step: { kind: 'pose', pose: 'sink' } },
        { at: 620, step: { kind: 'pose', pose: null } },
        { at: 620, step: { kind: 'hold', on: false } },
      ];
    case 'ask':
      // It needs the person: it rises a little, looks out, and waits.
      return [
        { at: 0, step: { kind: 'look', look: 'open' } },
        { at: 0, step: { kind: 'pose', pose: 'perk' } },
        { at: 420, step: { kind: 'pose', pose: null } },
        { at: 1100, step: { kind: 'settle' } },
      ];
  }
}

/** How long a list of cues lasts. */
export function lengthOf(cues: readonly Cue[]): number {
  let end = 0;
  for (const cue of cues) end = Math.max(end, cue.at);
  return end;
}
