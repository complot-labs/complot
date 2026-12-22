import { useLayoutEffect, useRef, useState } from 'react';
import { CHARACTER_COLORS, type CharacterColor, characterColor } from '../colors';
import { BODY_LIST } from '../face/bodies';
import { Face } from '../face/Face';
import { type FaceChoice, FacePicker } from '../face/FacePicker';
import { FACE_STATES, type FaceState, type GestureId, LOOKS, type Look } from '../face/looks';
import { formatSeed } from '../face/recipe';
import { perform } from '../face/stage';
import { Strips } from './Strips';

const WALL_SIZES = [20, 28, 32, 56] as const;
const LADDER = [16, 20, 24, 28, 32, 36, 56, 96] as const;
const GESTURES: readonly GestureId[] = ['blink', 'shift', 'swell', 'nod'];
const NAMES = [
  'Ada',
  'Bruno',
  'Cleo',
  'Dario',
  'Edda',
  'Félix',
  'Gala',
  'Hugo',
  'Inés',
  'Joel',
] as const;
const PICKER_COLORS = CHARACTER_COLORS.map((id) => ({
  id,
  value: characterColor(id),
  label: id,
}));

const colorOf = (index: number): string =>
  characterColor(CHARACTER_COLORS[index % CHARACTER_COLORS.length] as CharacterColor);
const seedOf = (index: number): string =>
  formatSeed(BODY_LIST[index % 12]?.id ?? 'stone', `v${index}`);

const BUTTON =
  'h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink';
const HEAD = 'text-title font-semibold';
const NOTE = 'text-meta text-ink-3';

/** One expression held still: the look is set on the drawn character, past its state. */
function LookSample({ look, index }: { look: Look; index: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const state: FaceState = look === 'glad' ? 'done' : look === 'shut' ? 'asleep' : 'idle';
  useLayoutEffect(() => {
    const drawn = ref.current?.querySelector<HTMLElement>('.chr');
    if (drawn) drawn.dataset.look = look;
  }, [look]);
  return (
    <span ref={ref} className="flex flex-col items-center gap-8" data-look-sample={look}>
      <Face
        seed={formatSeed('tile', 'look')}
        color={colorOf(index)}
        size={56}
        state={state}
        still
      />
      <span className={NOTE}>{look}</span>
    </span>
  );
}

export function FacesSection() {
  const [wallSize, setWallSize] = useState<(typeof WALL_SIZES)[number]>(56);
  const [played, setPlayed] = useState<FaceState>('idle');
  const [picked, setPicked] = useState<FaceChoice<CharacterColor>>({
    seed: formatSeed('cloud', 'ada'),
    color: 'green',
  });
  const stage = useRef<HTMLDivElement>(null);

  const play = (gesture: GestureId): void => {
    for (const drawn of stage.current?.querySelectorAll('.chr') ?? []) perform(drawn, gesture);
  };

  return (
    <div className="flex flex-col gap-32">
      <section className="flex flex-col gap-16" data-block="wall">
        <div className="flex flex-wrap items-center gap-12">
          <h2 className={HEAD}>Every body in every state</h2>
          <div className="flex gap-4">
            {WALL_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                data-wall-size={size}
                aria-pressed={wallSize === size}
                onClick={() => setWallSize(size)}
                className={BUTTON}
              >
                {size}
              </button>
            ))}
          </div>
        </div>
        <div className="motif-dev-wall" data-wall>
          <span />
          {FACE_STATES.map((state) => (
            <span key={state} className={NOTE}>
              {state}
            </span>
          ))}
          {BODY_LIST.map((body, row) => (
            <div key={body.id} className="contents" data-wall-body={body.id}>
              <span className={NOTE}>{body.id}</span>
              {FACE_STATES.map((state) => (
                <Face
                  key={state}
                  seed={formatSeed(body.id, `v${row}`)}
                  color={colorOf(row)}
                  size={wallSize}
                  state={state}
                  ringed
                />
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-16" data-block="ladder">
        <h2 className={HEAD}>The size ladder</h2>
        <div className="flex flex-col gap-12">
          {LADDER.map((size) => (
            <div key={size} className="flex items-center gap-16" data-ladder={size}>
              <span className={`${NOTE} w-(--space-24) tabular-nums`}>{size}</span>
              {BODY_LIST.map((body, index) => (
                <Face
                  key={body.id}
                  seed={formatSeed(body.id, `v${index}`)}
                  color={colorOf(index)}
                  size={size}
                />
              ))}
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-16" data-block="silhouettes">
        <h2 className={HEAD}>Twelve silhouettes, black on white</h2>
        <div className="motif-dev-proof">
          {([20, 16] as const).map((size) => (
            <div key={size} className="flex items-center gap-12" data-proof={size}>
              <span className="motif-dev-proof-note tabular-nums">{size}</span>
              {BODY_LIST.map((body) => (
                <svg
                  key={body.id}
                  viewBox="0 0 100 100"
                  width={size}
                  height={size}
                  aria-label={body.id}
                  role="img"
                >
                  <path d={body.path} />
                </svg>
              ))}
            </div>
          ))}
          <div className="flex items-center gap-12" data-proof="eyes">
            <span className="motif-dev-proof-note tabular-nums">20</span>
            {BODY_LIST.map((body, index) => (
              <Face key={body.id} seed={formatSeed(body.id, `v${index}`)} size={20} still />
            ))}
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-16" data-block="looks">
        <h2 className={HEAD}>The expressions</h2>
        <div className="flex flex-wrap gap-24">
          {LOOKS.map((look, index) => (
            <LookSample key={look} look={look} index={index + 2} />
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-16" data-block="stage">
        <div className="flex flex-wrap items-center gap-12">
          <h2 className={HEAD}>Gestures and changes</h2>
          <div className="flex flex-wrap gap-4">
            {FACE_STATES.map((state) => (
              <button
                key={state}
                type="button"
                data-replay={state}
                aria-pressed={played === state}
                onClick={() => setPlayed(state)}
                className={BUTTON}
              >
                {state}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-4">
            {GESTURES.map((gesture) => (
              <button
                key={gesture}
                type="button"
                data-gesture={gesture}
                onClick={() => play(gesture)}
                className={BUTTON}
              >
                {gesture}
              </button>
            ))}
          </div>
        </div>
        <div ref={stage} className="motif-dev-play" data-play={played}>
          <Face seed={formatSeed('arch', 'stage')} color={colorOf(1)} size={96} state={played} />
          <Face seed={formatSeed('cloud', 'stage')} color={colorOf(4)} size={56} state={played} />
          <Face seed={formatSeed('stone', 'stage')} color={colorOf(6)} size={32} state={played} />
          <Face seed={formatSeed('kite', 'stage')} color={colorOf(8)} size={28} state={played} />
          <Face seed={formatSeed('bean', 'stage')} color={colorOf(3)} size={20} state={played} />
        </div>
      </section>

      <section className="flex flex-col gap-16" data-block="strips">
        <h2 className={HEAD}>Each gesture, pose by pose</h2>
        <Strips size={56} />
        <Strips size={28} />
      </section>

      <section className="flex flex-col gap-16" data-block="picker">
        <h2 className={HEAD}>The picker</h2>
        <div className="w-[420px]">
          <FacePicker value={picked} colors={PICKER_COLORS} onChange={setPicked} />
        </div>
        <p className={`${NOTE} tabular-nums`} data-picked>
          {picked.seed} · {picked.color}
        </p>
      </section>

      <section className="flex flex-col gap-16" data-block="roster">
        <h2 className={HEAD}>In a list</h2>
        <div className="flex flex-wrap gap-32">
          <ul className="flex w-[260px] flex-col gap-4">
            {NAMES.map((name, index) => {
              const state = FACE_STATES[index % FACE_STATES.length] ?? 'idle';
              return (
                <li key={name} className="flex h-(--space-48) items-center gap-12 rounded-md px-8">
                  <Face seed={seedOf(index)} size={32} state={state} color={colorOf(index)} />
                  <span className="flex min-w-0 flex-col">
                    <span className="text-ui text-ink">{name}</span>
                    <span className={NOTE}>{state}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <ul className="flex w-[260px] flex-col gap-4" data-roster="idle">
            {NAMES.map((name, index) => (
              <li key={name} className="flex h-(--space-48) items-center gap-12 rounded-md px-8">
                <Face seed={seedOf(index * 5 + 2)} size={32} color={colorOf(index + 3)} />
                <span className="flex min-w-0 flex-col">
                  <span className="text-ui text-ink">{name}</span>
                  <span className={NOTE}>idle</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
