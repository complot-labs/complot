import { useEffect, useRef, useState } from 'react';
import { CHARACTER_COLORS, type CharacterColor, characterColor } from '../colors';
import { BODY_LIST } from '../face/bodies';
import { Face } from '../face/Face';
import type { FaceState } from '../face/looks';
import { formatSeed } from '../face/recipe';
import { theTroupe } from '../face/stage';
import { Shimmer } from '../indicator/Shimmer';
import { WorkingIndicator } from '../indicator/WorkingIndicator';

/** What the bench can hold, one at a time, so each can be measured alone. */
const CASES = [
  'empty',
  'tick',
  'five-idle',
  'one-working',
  'one-browsing',
  'one-thinking',
  'one-waiting',
  'thirty-idle',
  'thirty-working',
  'indicator',
  'indicators',
  'shimmer',
] as const;
type Case = (typeof CASES)[number];

const THIRTY = Array.from({ length: 30 }, (_, index) => index);
const BUTTON =
  'h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink';

const colorOf = (index: number): string =>
  characterColor(CHARACTER_COLORS[index % CHARACTER_COLORS.length] as CharacterColor);
const seedOf = (index: number): string =>
  formatSeed(BODY_LIST[index % BODY_LIST.length]?.id ?? 'stone', `bench${index}`);

function Cast({ count, state }: { count: number; state: FaceState }) {
  return THIRTY.slice(0, count).map((index) => (
    <Face key={index} seed={seedOf(index)} size={32} state={state} color={colorOf(index)} />
  ));
}

/** The least there is: one small square that changes ten times a second. */
function Tick() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let lit = false;
    const timer = setInterval(() => {
      lit = !lit;
      ref.current?.style.setProperty('opacity', lit ? '1' : '0.3');
    }, 100);
    return () => clearInterval(timer);
  }, []);
  return <span ref={ref} className="motif-dev-tick" />;
}

/** What the characters' one scheduler did in the last second. */
function TroupeReadout() {
  const [line, setLine] = useState('');
  useEffect(() => {
    let before = theTroupe().stats();
    const read = (): void => {
      const stats = theTroupe().stats();
      setLine(
        `characters ${stats.members} · on screen ${stats.onScreen} · waiting steps ${stats.pending} · timer ${stats.armed ? 'set' : 'off'} · in the last second: ${stats.wakes - before.wakes} wakes, ${stats.steps - before.steps} steps`,
      );
      before = stats;
    };
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="text-meta text-ink-3 tabular-nums" data-troupe>
      {line}
    </p>
  );
}

/**
 * One load at a time, for the measurements: the characters as the product
 * draws them (a roster of five at rest, one at work), and the indicator.
 */
export function BenchSection() {
  const [active, setActive] = useState<Case>('empty');
  const [readout, setReadout] = useState(false);

  return (
    <div className="flex flex-col gap-16" data-block="bench">
      <div className="flex flex-wrap items-center gap-4">
        {CASES.map((entry) => (
          <button
            key={entry}
            type="button"
            data-bench={entry}
            aria-pressed={active === entry}
            onClick={() => setActive(entry)}
            className={BUTTON}
          >
            {entry}
          </button>
        ))}
        <span className="w-(--space-12)" />
        <button
          type="button"
          data-action="troupe"
          aria-pressed={readout}
          onClick={() => setReadout((now) => !now)}
          className={BUTTON}
        >
          scheduler readout
        </button>
        {/* For the measurements: the scheduler's totals so far, written without drawing anything. */}
        <button
          type="button"
          data-action="count"
          onClick={(event) => {
            const { wakes, steps } = theTroupe().stats();
            event.currentTarget.dataset.count = `${wakes} ${steps}`;
          }}
          className={BUTTON}
        >
          count
        </button>
      </div>
      {readout && <TroupeReadout />}
      <div
        className="flex min-h-(--space-48) flex-wrap items-center gap-12 p-12"
        data-bench-stage={active}
      >
        {active === 'tick' && <Tick />}
        {active === 'five-idle' && <Cast count={5} state="idle" />}
        {active === 'one-working' && <Cast count={1} state="working" />}
        {active === 'one-browsing' && <Cast count={1} state="browsing" />}
        {active === 'one-thinking' && <Cast count={1} state="thinking" />}
        {active === 'one-waiting' && <Cast count={1} state="waiting" />}
        {active === 'thirty-idle' && <Cast count={30} state="idle" />}
        {active === 'thirty-working' && <Cast count={30} state="working" />}
        {active === 'indicator' && <WorkingIndicator size={14} />}
        {active === 'indicators' &&
          THIRTY.map((index) => <WorkingIndicator key={index} size={14} />)}
        {active === 'shimmer' && <Shimmer>Thinking about the settings page</Shimmer>}
      </div>
    </div>
  );
}
