import { useState } from 'react';
import { Shimmer } from '../indicator/Shimmer';
import {
  INDICATOR_PATTERNS,
  type IndicatorSize,
  WorkingIndicator,
} from '../indicator/WorkingIndicator';

const SIZES: readonly IndicatorSize[] = [12, 14, 16];

export function IndicatorSection() {
  const [second, setSecond] = useState(false);
  return (
    <div className="flex flex-col gap-32">
      <section className="flex flex-col gap-16">
        <h2 className="text-title font-semibold">Working indicator</h2>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-24">
          {INDICATOR_PATTERNS.map((pattern) => (
            <li key={pattern} className="flex flex-col gap-12" data-pattern-card={pattern}>
              <div className="flex items-center gap-24 text-ink">
                <span className="motif-dev-zoom">
                  <WorkingIndicator size={16} pattern={pattern} />
                </span>
                {SIZES.map((size) => (
                  <WorkingIndicator key={size} size={size} pattern={pattern} />
                ))}
              </div>
              <p className="flex items-center gap-6 text-meta text-ink-3">
                <WorkingIndicator size={12} pattern={pattern} />
                <span>
                  {pattern} · Reading 3 files · <span className="tabular-nums">12s</span>
                </span>
              </p>
            </li>
          ))}
        </ul>
        <p className="text-meta text-ink-3">
          Each pattern enlarged, then at 12, 14 and 16 px, then in a work row. Thinking, working,
          writing, several at once. The default is work.
        </p>
        <div className="flex flex-wrap items-center gap-24">
          <span className="flex items-center gap-6 text-ui text-ink-3">
            <WorkingIndicator size={14} /> Thinking
          </span>
          <span className="flex items-center gap-6 text-ui text-busy">
            <WorkingIndicator size={14} /> in the working color
          </span>
          <span className="flex items-center gap-6 text-ui text-accent">
            <WorkingIndicator size={16} /> in the accent
          </span>
        </div>
      </section>

      <section className="flex flex-col gap-16">
        <h2 className="text-title font-semibold">Shimmer</h2>
        <div className="flex flex-col gap-12 text-ui text-ink-3">
          <span className="flex items-center gap-6" data-shimmer-row="first">
            <WorkingIndicator size={14} />
            <Shimmer>Thinking about the migration plan</Shimmer>
          </span>
          {second && (
            <span className="flex items-center gap-6" data-shimmer-row="second">
              <WorkingIndicator size={14} />
              <Shimmer>Running the test suite</Shimmer>
            </span>
          )}
          <span className="text-prose" data-shimmer-row="large">
            <Shimmer>A longer label in prose size, to see the band travel</Shimmer>
          </span>
        </div>
        <div>
          <button
            type="button"
            data-action="second-shimmer"
            onClick={() => setSecond((value) => !value)}
            className="h-(--control-h) rounded-md px-8 text-ui text-ink-2 hover:bg-fill-1"
          >
            {second ? 'Remove the second shimmer' : 'Mount a second shimmer'}
          </button>
        </div>
        <p className="text-meta text-ink-3">
          Only the newest shimmer runs; the others show their label still.
        </p>
      </section>
    </div>
  );
}
