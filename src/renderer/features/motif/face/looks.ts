/**
 * What a character can express and how each state of an agent uses it.
 *
 * A look is a shape of the two eyes. A state has a look to rest on, a form
 * (the body, or what the body gives way to), and a small repertoire of
 * gestures that the troupe plays now and then. A gesture is a short list of
 * timed steps; a step is one change the face applies at once. Nothing here
 * touches the document.
 *
 * The numbers are a budget. Every picture the window draws costs the same few
 * milliseconds of one core, however little changed in it, and an animation or
 * a transition asks for one at every refresh of the display, however coarse
 * its steps. So nothing here is animated by the page: every motion is a few
 * held pictures, each a step in a list, and what a character costs is the
 * number of its steps. A picture drawn after seconds of nothing costs two or
 * three times one in a run of them, so a roster at rest may ask for one about
 * every fifteen seconds, all its characters together: a gesture at rest is one
 * (the eyes find another place) or two (they shut, they open) and a crowd
 * shares one budget of gestures. A character at work may ask for about three
 * a second: what goes round it steps on a beat, and its eyes move on the same
 * beat. A change of state is a moment of four to nine pictures, twelve a
 * second.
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

/**
 * What stands where the body stands: the body itself, or the three dots of a thought. `bang`
 * is the body with the mark of failure at its corner: a failed character keeps its face.
 */
export type Form = 'body' | 'dots' | 'bang';

/** A passing posture of the whole character. */
export type Pose = 'perk' | 'hop' | 'swell' | 'sink';

/** Each step is one picture: whatever it changes, it changes at once. */
export type Step =
  | { readonly kind: 'look'; readonly look: Look }
  | { readonly kind: 'blink'; readonly on: boolean }
  /** Turn the eyes: each axis from −1 to 1 of their reach. */
  | { readonly kind: 'gaze'; readonly x: number; readonly y: number }
  /** Eyes back to where the state rests them, in the state's look. */
  | { readonly kind: 'settle' }
  /** `go`: how far into the posture, 1 when left out; a moment passes through a few. */
  | { readonly kind: 'pose'; readonly pose: Pose | null; readonly go?: number }
  /** Keep the body while a moment plays, though the state's form is another. */
  | { readonly kind: 'hold'; readonly on: boolean }
  /** The dots of a finished run, at one of their `BURST_FRAMES` places; `null`: gone. */
  | { readonly kind: 'burst'; readonly frame: number | null }
  /** One step of a steady loop: the satellite moves on, the next dot lights. */
  | { readonly kind: 'beat'; readonly frame: number }
  /** Everything back to the still pose of the state. */
  | { readonly kind: 'still' };

export interface Cue {
  /** Milliseconds from the start of the gesture. */
  readonly at: number;
  readonly step: Step;
}

export type GestureId = 'blink' | 'shift' | 'swell' | 'nod';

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
  /** Every character in this state gestures at the same moment, in the same picture. */
  readonly chorus: boolean;
  /** Steady stepped motion while the state lasts. */
  readonly loop: 'orbit' | 'dots' | null;
  /** While the loop steps, the eyes move with it: along lines, or all over a page. */
  readonly eyes: 'lines' | 'page' | null;
}

export const MANNERS: Readonly<Record<FaceState, Manner>> = {
  idle: {
    look: 'soft',
    form: 'body',
    gaze: 'own',
    follows: true,
    gestures: [
      ['shift', 3],
      ['blink', 2],
    ],
    pause: [18000, 30000],
    shares: true,
    chorus: false,
    loop: null,
    eyes: null,
  },
  listening: {
    look: 'wide',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [['blink', 1]],
    pause: [26000, 40000],
    shares: true,
    chorus: false,
    loop: null,
    eyes: null,
  },
  thinking: {
    look: 'open',
    form: 'dots',
    gaze: 'own',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    chorus: false,
    loop: 'dots',
    eyes: null,
  },
  working: {
    look: 'open',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    chorus: false,
    loop: 'orbit',
    eyes: 'lines',
  },
  browsing: {
    look: 'wide',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    chorus: false,
    loop: 'orbit',
    eyes: 'page',
  },
  waiting: {
    look: 'flat',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [['swell', 1]],
    pause: [7000, 10000],
    shares: false,
    chorus: true,
    loop: null,
    eyes: null,
  },
  done: {
    look: 'glad',
    form: 'body',
    gaze: 'own',
    follows: true,
    gestures: [],
    pause: [0, 0],
    shares: true,
    chorus: false,
    loop: null,
    eyes: null,
  },
  failed: {
    look: 'worry',
    form: 'bang',
    gaze: 'ahead',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    chorus: false,
    loop: null,
    eyes: null,
  },
  asleep: {
    look: 'shut',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [],
    pause: [0, 0],
    shares: false,
    chorus: false,
    loop: null,
    eyes: null,
  },
  limited: {
    look: 'drowsy',
    form: 'body',
    gaze: 'ahead',
    follows: false,
    gestures: [['nod', 1]],
    pause: [26000, 40000],
    shares: true,
    chorus: false,
    loop: null,
    eyes: null,
  },
};

// ------------------------------------------------------------------ timing

/** How long the eyes stay shut in a blink. */
export const BLINK_MS = 110;
/** A moment is drawn twelve pictures a second. */
export const PICTURE_MS = 80;
/** The dots of a finished run fly off in this many pictures. */
export const BURST_FRAMES = 7;
/** One step of a steady loop: about three a second. */
export const BEAT_MS = 320;
/** The satellite goes round in this many steps: once in a little under four seconds. */
export const ORBIT_STEPS = 12;
/** A character at work blinks once in this many beats. */
export const WORK_BLINK_BEATS: readonly [least: number, most: number] = [20, 44];
/** The eyes follow the pointer at most this often. */
export const AIM_MS = 180;
/** The pointer has stopped: the eyes go back to their rest after this long. */
export const AIM_REST_MS = 2400;
/** The pointer this far away, in pixels, turns the eyes all the way. */
export const AIM_FULL = 180;
/** A crowd at rest gestures, all of it together, as often as this many characters alone would. */
export const SHARE = 1;

/** A source of numbers in [0, 1). */
export type Roll = () => number;

const span = (roll: Roll, least: number, most: number): number =>
  Math.round(least + (most - least) * roll());

/** The timed steps of one gesture at rest: one picture or two. */
export function gestureCues(id: GestureId, roll: Roll): readonly Cue[] {
  switch (id) {
    case 'blink':
      return [
        { at: 0, step: { kind: 'blink', on: true } },
        { at: BLINK_MS, step: { kind: 'blink', on: false } },
      ];
    case 'shift': {
      // The eyes find another place to rest, off to one side, and stay there: one picture.
      const side = roll() < 0.5 ? -1 : 1;
      const x = side * (0.45 + 0.5 * roll());
      return [{ at: 0, step: { kind: 'gaze', x, y: -0.8 + 1.2 * roll() } }];
    }
    case 'swell':
      // Still looking at the person, it swells once; its ring answers.
      return [
        { at: 0, step: { kind: 'pose', pose: 'swell' } },
        { at: 260, step: { kind: 'pose', pose: null } },
      ];
    case 'nod':
      // The eyes fall shut, stay shut a while, and come half open again.
      return [
        { at: 0, step: { kind: 'blink', on: true } },
        { at: 900, step: { kind: 'blink', on: false } },
      ];
  }
}

// ----------------------------------------------------------------- at work

/** Where the eyes of a character at work are in what it reads. */
export interface Reading {
  /** The next stop on the line, from 0. */
  stop: number;
  /** How many stops the line has; 0 before the first line. */
  stops: number;
  /** How low the line is, from −1 to 1 of the eyes' reach. */
  line: number;
  /** Beats until the next blink. */
  blink: number;
}

export function newReading(roll: Roll): Reading {
  return { stop: 0, stops: 0, line: 0, blink: span(roll, ...WORK_BLINK_BEATS) };
}

/**
 * What the eyes do on one beat of work: most beats they jump to the next stop
 * of the line they read (on a page: anywhere on it), some beats they stay on
 * a word. They move in the picture the beat draws anyway, so reading asks for
 * no picture of its own.
 */
export function readSteps(reading: Reading, eyes: 'lines' | 'page', roll: Roll): readonly Step[] {
  if (roll() < 0.36) return [];
  if (eyes === 'page') {
    return [{ kind: 'gaze', x: -1 + 2 * roll(), y: -1 + 2 * roll() }];
  }
  const steps: Step[] = [];
  if (reading.stop >= reading.stops) {
    // A new line: back to its start, a little lower or higher, sometimes read more closely.
    reading.stops = 3 + Math.floor(roll() * 3);
    reading.stop = 0;
    reading.line = -0.2 + 0.7 * roll();
    steps.push({ kind: 'look', look: roll() < 0.4 ? 'focus' : 'open' });
  }
  const x = -0.85 + (1.7 * reading.stop) / (reading.stops - 1);
  reading.stop++;
  steps.push({ kind: 'gaze', x, y: reading.line });
  return steps;
}

/** Counts one beat; `true` on the beat the character blinks. */
export function blinksNow(reading: Reading, roll: Roll): boolean {
  reading.blink--;
  if (reading.blink > 0) return false;
  reading.blink = span(roll, ...WORK_BLINK_BEATS);
  return true;
}

// ----------------------------------------------------------------- moments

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

/** A posture taken in two pictures. */
const into = (pose: Pose, at: number): Cue[] => [
  { at, step: { kind: 'pose', pose, go: 0.6 } },
  { at: at + PICTURE_MS, step: { kind: 'pose', pose } },
];
/** And left in two; the second is at `at`. */
const outOf = (pose: Pose, at: number): Cue[] => [
  { at: at - PICTURE_MS, step: { kind: 'pose', pose, go: 0.45 } },
  { at, step: { kind: 'pose', pose: null } },
];

export function momentCues(id: MomentId): readonly Cue[] {
  switch (id) {
    case 'listen':
      // Work arrives: the eyes widen, a small perk upward, then it settles into the work.
      return [
        { at: 0, step: { kind: 'hold', on: true } },
        { at: 0, step: { kind: 'look', look: 'wide' } },
        { at: 0, step: { kind: 'gaze', x: 0, y: -0.5 } },
        ...into('perk', 0),
        { at: 4 * PICTURE_MS, step: { kind: 'look', look: 'keen' } },
        ...outOf('perk', 6 * PICTURE_MS),
        { at: 9 * PICTURE_MS, step: { kind: 'hold', on: false } },
        { at: 9 * PICTURE_MS, step: { kind: 'settle' } },
      ];
    case 'cheer': {
      // Finished: a hop, and the app's dots fly off, a picture at a time.
      const cues: Cue[] = [...into('hop', 0), ...outOf('hop', 3 * PICTURE_MS)];
      for (let frame = 1; frame <= BURST_FRAMES; frame++) {
        cues.push({ at: (frame - 1) * PICTURE_MS, step: { kind: 'burst', frame } });
      }
      cues.push({ at: BURST_FRAMES * PICTURE_MS, step: { kind: 'burst', frame: null } });
      return cues.sort((a, b) => a.at - b.at);
    }
    case 'dismay':
      // Something broke: troubled eyes, it sinks, then gives way to the mark.
      return [
        { at: 0, step: { kind: 'hold', on: true } },
        ...into('sink', 0),
        ...outOf('sink', 7 * PICTURE_MS),
        { at: 7 * PICTURE_MS, step: { kind: 'hold', on: false } },
      ];
    case 'ask':
      // It needs the person: it rises a little, looks out, and waits.
      return [
        { at: 0, step: { kind: 'look', look: 'open' } },
        ...into('perk', 0),
        ...outOf('perk', 5 * PICTURE_MS),
        { at: 13 * PICTURE_MS, step: { kind: 'settle' } },
      ];
  }
}

/** The pictures a list of cues asks the window to draw: one for each moment something changes. */
export function picturesOf(cues: readonly Cue[]): number {
  return new Set(cues.map((cue) => cue.at)).size;
}

/** How long a list of cues lasts. */
export function lengthOf(cues: readonly Cue[]): number {
  let end = 0;
  for (const cue of cues) end = Math.max(end, cue.at);
  return end;
}
