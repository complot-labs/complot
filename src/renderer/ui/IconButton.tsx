import type { ComponentProps, ReactNode } from 'react';
import type { ShortcutId } from '../registries/shortcuts';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { type Side, Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** The accessible name, and the tooltip. A glyph alone always has both. */
  readonly label: string;
  readonly icon?: IconName;
  /** A custom glyph (a provider mark, the app mark) instead of `icon`. */
  readonly children?: ReactNode;
  /** The shortcut that does the same; shown in the tooltip. */
  readonly shortcut?: ShortcutId;
  readonly keys?: string;
  readonly size?: 24 | 28 | 32;
  readonly variant?: 'quiet' | 'outline' | 'primary';
  /** A toggle: `true` or `false` sets aria-pressed and the active look. */
  readonly pressed?: boolean;
  readonly tooltipSide?: Side;
}

/** A square, glyph-only button. The label is its name and its tooltip. */
export function IconButton({
  label,
  icon,
  children,
  shortcut,
  keys,
  size = 28,
  variant = 'quiet',
  pressed,
  tooltipSide = 'bottom',
  className,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip
      label={label}
      side={tooltipSide}
      {...(shortcut === undefined ? {} : { shortcut })}
      {...(keys === undefined ? {} : { keys })}
    >
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        {...rest}
        className={cx('ui-btn', className)}
        data-variant={variant}
        data-size={size}
        data-icon-only=""
      >
        {icon === undefined ? children : <Icon name={icon} size={size === 24 ? 14 : 16} />}
      </button>
    </Tooltip>
  );
}
