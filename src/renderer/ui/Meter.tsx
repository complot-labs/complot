import type { Tone } from './Badge';
import { cx } from './cx';

export interface MeterProps {
  /** 0 – 100: how much is used. */
  readonly value: number;
  /** What is measured, e.g. "Weekly limit". */
  readonly label: string;
  /** How the value reads aloud, e.g. "62 %, resets 3:45 pm". Defaults to the percent. */
  readonly valueText?: string;
  readonly tone?: Exclude<Tone, 'busy'>;
  /** The value is not current: drawn in the quiet ink, whatever its tone. Its age is said in words beside it. */
  readonly stale?: boolean;
  readonly className?: string;
}

const clamp = (value: number): number => Math.min(100, Math.max(0, value));

/**
 * A thin bar on a hairline. The hairline is the whole way and keeps the floor of a mark (3:1)
 * on every layer, so an empty meter still reads; the bar is drawn on the layer itself, so
 * every tone keeps its own contrast. Any share above nothing shows at least a dot.
 */
export function Meter({
  value,
  label,
  valueText,
  tone = 'neutral',
  stale = false,
  className,
}: MeterProps) {
  const percent = clamp(value);
  return (
    // biome-ignore lint/a11y/useSemanticElements: the native meter cannot be drawn with the tokens
    <span
      className={cx('ui-meter', className)}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      aria-valuetext={valueText ?? `${Math.round(percent)} %`}
      data-tone={tone}
      data-stale={stale ? '' : undefined}
    >
      <span className="ui-meter-track">
        {percent > 0 && <span className="ui-meter-fill" style={{ width: `${percent}%` }} />}
      </span>
    </span>
  );
}
