import { Slider as Base } from '@base-ui/react/slider';
import { cx } from './cx';

export interface SliderProps {
  readonly value: number;
  readonly onValueChange: (value: number) => void;
  /** Called once when the drag ends or a key was used: the moment to persist. */
  readonly onValueCommitted?: (value: number) => void;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly labelledBy?: string;
  /** The readout, e.g. `(v) => v + ' %'`. Pass `null` for no readout. */
  readonly format?: ((value: number) => string) | null;
  readonly className?: string;
}

const first = (value: number | readonly number[]): number =>
  typeof value === 'number' ? value : (value[0] ?? 0);

/** A thin track, a round thumb, and the value in tabular figures beside it. */
export function Slider({
  value,
  onValueChange,
  onValueCommitted,
  min = 0,
  max = 100,
  step = 1,
  disabled,
  label,
  labelledBy,
  format = String,
  className,
}: SliderProps) {
  return (
    <Base.Root
      value={value}
      onValueChange={(next) => onValueChange(first(next))}
      onValueCommitted={(next) => onValueCommitted?.(first(next))}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      // The thumb stays inside the track at both ends, so it never rides over a neighbor.
      thumbAlignment="edge-client-only"
      className={cx('ui-slider', className)}
    >
      <Base.Control className="ui-slider-control">
        <Base.Track className="ui-slider-track">
          <Base.Indicator className="ui-slider-fill" />
          <Base.Thumb
            className="ui-slider-thumb"
            aria-label={label}
            aria-labelledby={labelledBy}
            {...(format === null ? {} : { getAriaValueText: (_text, current) => format(current) })}
          />
        </Base.Track>
      </Base.Control>
      {format !== null && <output className="ui-slider-value">{format(value)}</output>}
    </Base.Root>
  );
}
