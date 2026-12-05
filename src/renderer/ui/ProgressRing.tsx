import type { Tone } from './Badge';
import { cx } from './cx';
import { type Side, Tooltip } from './Tooltip';

export interface ProgressRingProps {
  /** 0 – 100. */
  readonly value: number;
  /** What is measured, e.g. "Context". The tooltip reads "Context 62 %". */
  readonly label: string;
  readonly tone?: Exclude<Tone, 'busy'>;
  /** The exact numbers, in place of "label percent": `Context 124,000 of 200,000 tokens · 62 %`. */
  readonly detail?: string;
  readonly tooltipSide?: Side;
  readonly className?: string;
}

const R = 5.25;
const LENGTH = 2 * Math.PI * R;

/** 14 px. How full something is, at a glance; the number is in the tooltip, tabular. */
export function ProgressRing({
  value,
  label,
  tone = 'neutral',
  detail,
  tooltipSide = 'bottom',
  className,
}: ProgressRingProps) {
  const percent = Math.round(Math.min(100, Math.max(0, value)));
  return (
    <Tooltip
      side={tooltipSide}
      label={<span data-numeric="">{detail ?? `${label} ${percent} %`}</span>}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a ring cannot be drawn with the native meter */}
      <svg
        className={cx('ui-ring', className)}
        viewBox="0 0 14 14"
        fill="none"
        strokeWidth="1.75"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent} %`}
        data-tone={tone}
      >
        <circle cx="7" cy="7" r={R} />
        <circle
          cx="7"
          cy="7"
          r={R}
          strokeLinecap="round"
          strokeDasharray={`${(LENGTH * percent) / 100} ${LENGTH}`}
          opacity={percent === 0 ? 0 : 1}
        />
      </svg>
    </Tooltip>
  );
}
