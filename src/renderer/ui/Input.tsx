import type { ComponentProps, ReactNode } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
  readonly size?: 28 | 32;
  /** A leading glyph inside the field. */
  readonly icon?: IconName;
  /** Something after the text: a keycap, a clear button. */
  readonly trailing?: ReactNode;
  readonly invalid?: boolean;
  /** Class of the field (the box); `className` goes to the input itself. */
  readonly fieldClassName?: string;
}

/** A well with a hairline. Focus strengthens the hairline and shows the ring around the whole field. */
export function Input({
  size = 32,
  icon,
  trailing,
  invalid,
  fieldClassName,
  className,
  ...rest
}: InputProps) {
  return (
    <label
      className={cx('ui-input', fieldClassName)}
      data-size={size}
      data-invalid={invalid ? '' : undefined}
    >
      {icon !== undefined && <Icon name={icon} />}
      <input
        type="text"
        spellCheck={false}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        {...rest}
        className={className}
      />
      {trailing}
    </label>
  );
}
