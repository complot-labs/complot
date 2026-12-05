import { useState } from 'react';
import { ACCENT_COLORS } from '../../../styles/accents';
import { FACE_COLORS } from '../colors';
import { Face } from '../face/Face';
import { type FaceChoice, FacePicker } from '../face/FacePicker';
import { FACE_STATES, type FaceState } from '../face/poses';

const SIZES = [20, 32, 56, 96] as const;
const WALL = Array.from({ length: 60 }, (_, index) => `agent-${index}`);
const NAMES = ['Ada', 'Bruno', 'Cleo', 'Dario', 'Edda', 'Félix', 'Gala', 'Hugo'] as const;

function colorOf(index: number): string | undefined {
  return FACE_COLORS[index % FACE_COLORS.length]?.value;
}

const BUTTON =
  'h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink';

export function FacesSection() {
  const [wallState, setWallState] = useState<FaceState>('idle');
  const [wallSize, setWallSize] = useState<(typeof SIZES)[number]>(56);
  const [mono, setMono] = useState(false);
  const [replay, setReplay] = useState<FaceState>('idle');
  const [picked, setPicked] = useState<FaceChoice>({ seed: 'Ada', color: ACCENT_COLORS.blue });

  return (
    <div className="flex flex-col gap-32">
      <section className="flex flex-col gap-16" data-block="wall">
        <div className="flex flex-wrap items-center gap-12">
          <h2 className="text-title font-semibold">Sixty faces</h2>
          <div className="flex gap-4">
            {SIZES.map((size) => (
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
          <div className="flex gap-4">
            {FACE_STATES.map((state) => (
              <button
                key={state}
                type="button"
                data-wall-state={state}
                aria-pressed={wallState === state}
                onClick={() => setWallState(state)}
                className={BUTTON}
              >
                {state}
              </button>
            ))}
          </div>
          <button
            type="button"
            data-action="mono"
            aria-pressed={mono}
            onClick={() => setMono((value) => !value)}
            className={BUTTON}
          >
            ink only
          </button>
        </div>
        <ul className="flex flex-wrap gap-16" data-wall>
          {WALL.map((seed, index) => (
            <li key={seed}>
              <Face
                seed={seed}
                size={wallSize}
                state={wallState}
                {...(mono || colorOf(index) === undefined
                  ? {}
                  : { color: colorOf(index) as string })}
              />
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-16" data-block="states">
        <div className="flex flex-wrap items-center gap-12">
          <h2 className="text-title font-semibold">Each state at each size</h2>
          <span className="text-meta text-ink-3">Play a change on the last row:</span>
          <div className="flex gap-4">
            {FACE_STATES.map((state) => (
              <button
                key={state}
                type="button"
                data-replay={state}
                aria-pressed={replay === state}
                onClick={() => setReplay(state)}
                className={BUTTON}
              >
                {state}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-[repeat(7,max-content)] items-center gap-x-32 gap-y-16">
          <span />
          {SIZES.map((size) => (
            <span key={size} className="text-micro text-ink-3 tabular-nums">
              {size}
            </span>
          ))}
          <span className="text-micro text-ink-3">ink, 56</span>
          <span className="text-micro text-ink-3">in a row</span>
          {FACE_STATES.map((state, row) => (
            <StateRow
              key={state}
              state={state}
              label={state}
              seed={`agent-${row + 3}`}
              tint={row + 1}
            />
          ))}
          <StateRow state={replay} label="played" seed="agent-12" tint={1} mark="replay" />
        </div>
      </section>

      <section className="flex flex-col gap-16" data-block="picker">
        <h2 className="text-title font-semibold">Face picker</h2>
        <FacePicker value={picked} onChange={setPicked} />
        <p className="text-meta text-ink-3 tabular-nums">
          seed {picked.seed} · color {picked.color ?? 'ink'}
        </p>
      </section>

      <section className="flex flex-col gap-16" data-block="roster">
        <h2 className="text-title font-semibold">In a list</h2>
        <ul className="flex w-[260px] flex-col">
          {NAMES.map((name, index) => {
            const state = FACE_STATES[index % FACE_STATES.length] ?? 'idle';
            return (
              <li key={name} className="flex h-(--control-h) items-center gap-8 rounded-md px-8">
                <Face
                  seed={name}
                  size={20}
                  state={state}
                  {...(colorOf(index + 1) === undefined
                    ? {}
                    : { color: colorOf(index + 1) as string })}
                />
                <span className="text-ui text-ink">{name}</span>
                <span className="min-w-0 flex-1" />
                <span className="text-meta text-ink-3">{state}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function StateRow({
  state,
  label,
  seed,
  tint,
  mark,
}: {
  state: FaceState;
  label: string;
  seed: string;
  tint: number;
  mark?: string;
}) {
  const color = colorOf(tint);
  return (
    <>
      <span className="text-meta text-ink-2" data-state-row={mark ?? state}>
        {label}
      </span>
      {SIZES.map((size) => (
        <Face
          key={size}
          seed={seed}
          size={size}
          state={state}
          {...(color === undefined ? {} : { color })}
        />
      ))}
      <Face seed={seed} size={56} state={state} />
      <span className="flex items-center gap-8 text-ui text-ink">
        <Face seed={seed} size={20} state={state} {...(color === undefined ? {} : { color })} />
        {seed}
      </span>
    </>
  );
}
