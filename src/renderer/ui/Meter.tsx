import type { CSSProperties } from 'react';
import type { Tone } from './Badge';
import { cx } from './cx';

export interface MeterProps {
  /** 0 – 100: how much is used. */
  readonly value: number;
  /** 0 – 100: where an even pace would be by now. Drawn as a tick; omit for none. */
  readonly pace?: number;
  /** What is measured, e.g. "Weekly limit". */
  readonly label: string;
  /** How the value reads aloud, e.g. "62 %, resets 3:45 pm". Defaults to the percent. */
  readonly valueText?: string;
  readonly tone?: Exclude<Tone, 'busy'>;
  readonly className?: string;
}

const clamp = (value: number): number => Math.min(100, Math.max(0, value));

/** A thin bar. The tick marks the even pace, so ahead and behind read at a glance. */
export function Meter({ value, pace, label, valueText, tone = 'neutral', className }: MeterProps) {
  const percent = clamp(value);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the native meter cannot be drawn with the tokens or carry the pace tick
    <span
      className={cx('ui-meter', className)}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-valuetext={valueText ?? `${Math.round(percent)} %`}
      data-tone={tone}
    >
      <span className="ui-meter-track">
        <span className="ui-meter-fill" style={{ width: `${percent}%` }} />
      </span>
      {pace !== undefined && (
        <span className="ui-meter-tick" style={{ '--pace': `${clamp(pace)}%` } as CSSProperties} />
      )}
    </span>
  );
}
