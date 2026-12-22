import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import type { ShortcutId } from '../registries/shortcuts';
import { BusyGlyph, useBusyPress } from './busy';
import { cx } from './cx';
import type { IconName } from './Icon';
import { Spinner } from './Spinner';
import { type Side, Tooltip } from './Tooltip';

export interface IconButtonProps extends Omit<ComponentProps<'button'>, 'children' | 'onClick'> {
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
  /** False: its tip is not made yet (a line of many nobody came to, `asked.ts`). It looks the same. */
  readonly tip?: boolean;
  /**
   * What it started is still running: the glyph turns (a turning arrow) or gives way to the
   * spinner, and presses wait. A press that returns a promise makes it busy by itself.
   */
  readonly busy?: boolean;
  /** The press. A promise it returns keeps the button busy until it settles. */
  readonly onClick?: (event: MouseEvent<HTMLButtonElement>) => unknown;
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
  tip = true,
  busy: owned = false,
  onClick,
  className,
  ...rest
}: IconButtonProps) {
  const { busy, press } = useBusyPress(onClick, owned);
  const glyph = size === 24 ? 14 : 16;
  const button = (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      aria-busy={busy || undefined}
      {...rest}
      onClick={press}
      className={cx('ui-btn', className)}
      data-variant={variant}
      data-size={size}
      data-icon-only=""
      data-busy={busy ? '' : undefined}
    >
      {icon !== undefined ? (
        <BusyGlyph name={icon} size={glyph} busy={busy} filled={pressed === true} />
      ) : busy ? (
        <Spinner size={glyph} />
      ) : (
        children
      )}
    </button>
  );
  if (!tip) return button;
  return (
    <Tooltip
      label={label}
      side={tooltipSide}
      {...(shortcut === undefined ? {} : { shortcut })}
      {...(keys === undefined ? {} : { keys })}
    >
      {button}
    </Tooltip>
  );
}
