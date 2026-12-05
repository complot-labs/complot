import { useEffect, useRef, useState } from 'react';
import { FACE_COLORS } from '../colors';
import { faceEngineStats } from '../face/engine';
import { Face } from '../face/Face';
import { Shimmer } from '../indicator/Shimmer';
import { WorkingIndicator } from '../indicator/WorkingIndicator';
import { CssFace } from './CssFace';

/** What the bench can hold, one at a time, so each can be measured alone. */
const CASES = [
  'empty',
  'tick',
  'face-working',
  'faces-idle',
  'faces-working',
  'css-idle',
  'css-working',
  'indicator',
  'indicators',
  'shimmer',
] as const;
type Case = (typeof CASES)[number];

const SEEDS = Array.from({ length: 30 }, (_, index) => `agent-${index}`);
const BUTTON =
  'h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1 aria-pressed:bg-fill-2 aria-pressed:text-ink';

function colorOf(index: number): string | undefined {
  return FACE_COLORS[index % FACE_COLORS.length]?.value;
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

function EngineReadout() {
  const [line, setLine] = useState('');
  useEffect(() => {
    let frames = faceEngineStats().frames;
    const read = (): void => {
      const stats = faceEngineStats();
      setLine(
        `faces ${stats.faces} · awake ${stats.awake} · ticks in the last second ${stats.frames - frames}`,
      );
      frames = stats.frames;
    };
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="text-meta text-ink-3 tabular-nums" data-engine>
      {line}
    </p>
  );
}

/**
 * One load at a time, for the measurements: thirty faces drawn the way the
 * product draws them, the same thirty built from elements, and the indicator.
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
          data-action="engine"
          aria-pressed={readout}
          onClick={() => setReadout((now) => !now)}
          className={BUTTON}
        >
          engine readout
        </button>
      </div>
      {readout && <EngineReadout />}
      <div
        className="flex min-h-(--space-48) flex-wrap items-center gap-12"
        data-bench-stage={active}
      >
        {active === 'tick' && <Tick />}
        {active === 'face-working' && <Face seed="agent-3" size={32} state="working" />}
        {active === 'faces-idle' &&
          SEEDS.map((seed, index) => (
            <Face key={seed} seed={seed} size={32} state="idle" color={colorOf(index)} />
          ))}
        {active === 'faces-working' &&
          SEEDS.map((seed, index) => (
            <Face key={seed} seed={seed} size={32} state="working" color={colorOf(index)} />
          ))}
        {active === 'css-idle' &&
          SEEDS.map((seed) => <CssFace key={seed} seed={seed} size={32} state="idle" />)}
        {active === 'css-working' &&
          SEEDS.map((seed) => <CssFace key={seed} seed={seed} size={32} state="working" />)}
        {active === 'indicator' && <WorkingIndicator size={14} />}
        {active === 'indicators' && SEEDS.map((seed) => <WorkingIndicator key={seed} size={14} />)}
        {active === 'shimmer' && <Shimmer>Thinking about the settings page</Shimmer>}
      </div>
    </div>
  );
}
