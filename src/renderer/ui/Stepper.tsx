import { NumberField } from '@base-ui/react/number-field';
import type { CSSProperties } from 'react';
import { useLanguage, useStrings } from '../lib/i18n';
import { cx } from './cx';
import { Icon } from './Icon';
import { uiStrings } from './strings';

export interface StepperProps {
  readonly value: number;
  readonly onValueChange: (value: number) => void;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** What the number counts ("min", "characters"), written after it inside the field. */
  readonly unit?: string;
  readonly disabled?: boolean;
  readonly label?: string;
  readonly labelledBy?: string;
  readonly className?: string;
}

/** For small integers: minus, the number and its unit, plus. The number is written the way the language writes it. */
export function Stepper({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  unit,
  disabled,
  label,
  labelledBy,
  className,
}: StepperProps) {
  const s = useStrings(uiStrings);
  const language = useLanguage();
  const digits = Math.max(String(max ?? value).length, String(min ?? value).length, 2);
  return (
    <NumberField.Root
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      locale={language}
    >
      <NumberField.Group
        className={cx('ui-stepper', className)}
        style={{ '--digits': digits } as CSSProperties}
      >
        <NumberField.Decrement aria-label={s.decrease}>
          <Icon name="minus" size={14} />
        </NumberField.Decrement>
        <NumberField.Input aria-label={label} aria-labelledby={labelledBy} />
        {unit !== undefined && <span className="ui-stepper-unit">{unit}</span>}
        <NumberField.Increment aria-label={s.increase}>
          <Icon name="plus" size={14} />
        </NumberField.Increment>
      </NumberField.Group>
    </NumberField.Root>
  );
}
