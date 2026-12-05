import { Checkbox as Base } from '@base-ui/react/checkbox';
import type { ReactNode } from 'react';
import { cx } from './cx';

export interface CheckboxProps {
  readonly checked: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  /** Some, not all: drawn as a dash. */
  readonly indeterminate?: boolean;
  readonly disabled?: boolean;
  /** Visible text beside the box. Without it, name the box with `label`. */
  readonly children?: ReactNode;
  readonly label?: string;
  readonly className?: string;
}

/** 16 px, radius 4. */
export function Checkbox({
  checked,
  onCheckedChange,
  indeterminate,
  disabled,
  children,
  label,
  className,
}: CheckboxProps) {
  const box = (
    <Base.Root
      checked={checked}
      indeterminate={indeterminate}
      onCheckedChange={(next) => onCheckedChange(next)}
      disabled={disabled}
      aria-label={label}
      className={cx('ui-check', children === undefined && className)}
    >
      <Base.Indicator
        render={
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
            <path
              d={indeterminate ? 'M4.5 8h7' : 'M4.25 8.4 6.9 11 11.75 5.4'}
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        }
      />
    </Base.Root>
  );
  if (children === undefined) return box;
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the box inside is the control
    <label className={cx('ui-choice', className)}>
      {box}
      <span>{children}</span>
    </label>
  );
}
