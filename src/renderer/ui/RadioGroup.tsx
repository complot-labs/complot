import { Radio } from '@base-ui/react/radio';
import { RadioGroup as Base } from '@base-ui/react/radio-group';
import type { ReactNode } from 'react';
import { cx } from './cx';

export interface RadioOption<T extends string> {
  readonly value: T;
  readonly label: ReactNode;
  readonly disabled?: boolean;
}

export interface RadioGroupProps<T extends string> {
  readonly value: T;
  readonly onValueChange: (value: T) => void;
  readonly options: readonly RadioOption<T>[];
  /** Names the group. */
  readonly label?: string;
  readonly labelledBy?: string;
  readonly orientation?: 'vertical' | 'horizontal';
  readonly disabled?: boolean;
  readonly className?: string;
}

/** One of a few, all visible. 16 px circles. */
export function RadioGroup<T extends string>({
  value,
  onValueChange,
  options,
  label,
  labelledBy,
  orientation = 'vertical',
  disabled,
  className,
}: RadioGroupProps<T>) {
  return (
    <Base
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      disabled={disabled}
      aria-label={label}
      aria-labelledby={labelledBy}
      data-orientation={orientation}
      className={cx('ui-radio-group', className)}
    >
      {options.map((option) => (
        // biome-ignore lint/a11y/noLabelWithoutControl: the radio inside is the control
        <label key={option.value} className="ui-choice">
          <Radio.Root value={option.value} disabled={option.disabled} className="ui-radio">
            <Radio.Indicator className="ui-radio-dot" />
          </Radio.Root>
          <span>{option.label}</span>
        </label>
      ))}
    </Base>
  );
}
