import { useLayoutEffect, useRef } from 'react';
import { CHARACTER_COLORS, characterColor } from '../colors';
import { applyAct, drawnIn } from '../face/apply';
import type { BodyId } from '../face/bodies';
import { Face } from '../face/Face';
import {
  type Cue,
  type FaceState,
  type GestureId,
  gestureCues,
  MANNERS,
  type MomentId,
  momentCues,
  newReading,
  readSteps,
  type Step,
} from '../face/looks';
import { formatSeed, geometryOf, recipeOf } from '../face/recipe';

/** A strip: the same character at each step of one gesture, standing still. */
interface Strip {
  readonly id: string;
  readonly note: string;
  readonly body: BodyId;
  readonly color: number;
  readonly state: FaceState;
  /** The state it was in before, drawn as the first frame. */
  readonly before?: FaceState;
  readonly frames: readonly (readonly Step[])[];
  /** Which of its pictures the strip shows, when it has more than fit; all of them otherwise. */
  readonly show?: readonly number[];
}

/** Numbers that are the same every time, so a strip never changes between two looks at it. */
function rolls(): () => number {
  let index = 0;
  return () => {
    index++;
    return (index * 0.618033988749895) % 1;
  };
}

/** One frame per moment of the list: everything done up to it. */
function framesOf(cues: readonly Cue[]): Step[][] {
  const times = [...new Set(cues.map((cue) => cue.at))].sort((a, b) => a - b);
  return times.map((time) => cues.filter((cue) => cue.at <= time).map((cue) => cue.step));
}

const gesture = (id: GestureId): Step[][] => framesOf(gestureCues(id, rolls()));
const moment = (id: MomentId): Step[][] => framesOf(momentCues(id));

/** A character at work, on the beats its eyes move: the dot has gone on, the eyes are elsewhere. */
function reading(eyes: 'lines' | 'page', count: number): Step[][] {
  const roll = rolls();
  const state = newReading(roll);
  const frames: Step[][] = [];
  let look: Step[] = [];
  for (let frame = 1; frames.length < count; frame++) {
    const steps = readSteps(state, eyes, roll);
    if (steps.length === 0) continue;
    look = [...look, ...steps].filter((step) => step.kind === 'look').slice(-1);
    frames.push([
      { kind: 'beat', frame },
      ...look,
      ...steps.filter((step) => step.kind === 'gaze'),
    ]);
  }
  return frames;
}
const beats = (...frames: number[]): Step[][] => frames.map((frame) => [{ kind: 'beat', frame }]);
const gazes = (...points: (readonly [number, number])[]): Step[][] =>
  points.map(([x, y]) => [{ kind: 'gaze', x, y }]);

const STRIPS: readonly Strip[] = [
  {
    id: 'blink',
    note: 'idle: a blink',
    body: 'stone',
    color: 0,
    state: 'idle',
    before: 'idle',
    frames: gesture('blink'),
  },
  {
    id: 'shift',
    note: 'idle: the eyes find another place to rest',
    body: 'pill',
    color: 5,
    state: 'idle',
    before: 'idle',
    frames: gesture('shift'),
  },
  {
    id: 'follow',
    note: 'idle: the eyes follow the pointer',
    body: 'tile',
    color: 1,
    state: 'idle',
    frames: gazes([-1, -1], [1, -0.4], [1, 1], [-0.6, 0.8]),
  },
  {
    id: 'listen',
    note: 'work arrives: eyes widen, it perks up',
    body: 'arch',
    color: 6,
    state: 'working',
    before: 'idle',
    frames: moment('listen'),
    show: [1, 2, 5],
  },
  {
    id: 'think',
    note: 'thinking: three dots in turn',
    body: 'cloud',
    color: 4,
    state: 'thinking',
    frames: beats(0, 1, 2),
  },
  {
    id: 'orbit',
    note: 'working: one dot goes round, a step at a time',
    body: 'bean',
    color: 7,
    state: 'working',
    frames: beats(0, 1, 2, 3),
  },
  {
    id: 'read',
    note: 'working: it reads, stop by stop, on the same beat',
    body: 'tile',
    color: 2,
    state: 'working',
    frames: reading('lines', 4),
  },
  {
    id: 'browse',
    note: 'in its browser: two dots, eyes all over the page',
    body: 'kite',
    color: 8,
    state: 'browsing',
    frames: reading('page', 4),
  },
  {
    id: 'ask',
    note: 'it needs the person: it rises, then waits',
    body: 'drop',
    color: 2,
    state: 'waiting',
    before: 'working',
    frames: moment('ask'),
    show: [1, 4],
  },
  {
    id: 'swell',
    note: 'waiting: a small swell now and then',
    body: 'clover',
    color: 9,
    state: 'waiting',
    before: 'waiting',
    frames: gesture('swell'),
  },
  {
    id: 'cheer',
    note: 'done: a hop, pleased eyes, the dots fly off',
    body: 'star',
    color: 3,
    state: 'done',
    before: 'working',
    frames: moment('cheer'),
    show: [1, 3, 5, 7],
  },
  {
    id: 'dismay',
    note: 'failed: it sinks, then gives way to the mark',
    body: 'fin',
    color: 6,
    state: 'failed',
    before: 'working',
    frames: moment('dismay'),
    show: [1, 3],
  },
  {
    id: 'nod',
    note: 'out of quota: a slow blink',
    body: 'pill',
    color: 0,
    state: 'limited',
    before: 'limited',
    frames: gesture('nod'),
  },
];

const colorOf = (index: number): string =>
  characterColor(CHARACTER_COLORS[index % CHARACTER_COLORS.length] ?? 'slate');

function Frame({
  seed,
  color,
  size,
  state,
  steps,
}: {
  seed: string;
  color: string;
  size: number;
  state: FaceState;
  steps: readonly Step[];
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const root = ref.current?.querySelector<HTMLElement>('.chr');
    if (!root) return;
    const geometry = geometryOf(recipeOf(seed), size);
    const manner = MANNERS[state];
    const rest = { look: manner.look, ahead: manner.gaze === 'ahead' } as const;
    const drawn = drawnIn(root);
    applyAct(drawn, geometry, { kind: 'still', ...rest });
    for (const step of steps) {
      applyAct(
        drawn,
        geometry,
        step.kind === 'settle' || step.kind === 'still' ? { kind: step.kind, ...rest } : step,
      );
    }
  }, [seed, size, state, steps]);
  return (
    <span ref={ref} className="motif-dev-frame">
      <Face seed={seed} color={color} size={size} state={state} still />
    </span>
  );
}

/** Every gesture and every change of state, as the few poses it passes through. */
export function Strips({ size }: { size: number }) {
  return (
    <div className="motif-dev-strips" data-strips={size}>
      {STRIPS.map((strip) => {
        const seed = formatSeed(strip.body, 'strip');
        const color = colorOf(strip.color);
        return (
          <figure key={strip.id} className="motif-dev-strip" data-strip={strip.id}>
            <div className="motif-dev-strip-frames">
              {strip.before !== undefined && (
                <Frame seed={seed} color={color} size={size} state={strip.before} steps={[]} />
              )}
              {strip.frames.map((steps, index) =>
                strip.show === undefined || strip.show.includes(index) ? (
                  <Frame
                    // biome-ignore lint/suspicious/noArrayIndexKey: the frames of a strip are positional
                    key={index}
                    seed={seed}
                    color={color}
                    size={size}
                    state={strip.state}
                    steps={steps}
                  />
                ) : null,
              )}
            </div>
            <figcaption className="text-meta text-ink-3">{strip.note}</figcaption>
          </figure>
        );
      })}
    </div>
  );
}
