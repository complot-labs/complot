import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { BusyGlyph, useBusyPress } from './busy';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

export type ButtonVariant = 'quiet' | 'primary' | 'outline' | 'danger' | 'warn';
export type ButtonSize = 24 | 28 | 32 | 36;

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'onClick'> {
  /**
   * `quiet` (default) has no fill at rest. `primary` is the accent fill: one
   * per view. `outline` is the secondary action in dialogs. `danger` is quiet
   * in the failure color and fills only with `fill`, inside a confirm dialog.
   * `warn` is the same in the warning color: for a step that removes a limit
   * and loses nothing.
   */
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly icon?: IconName;
  readonly iconEnd?: IconName;
  /** Danger and warn only: the filled form. */
  readonly fill?: boolean;
  /** Fills the width of its container. */
  readonly block?: boolean;
  /**
   * Busy, and presses wait. With an `icon`, the icon answers (a turning arrow turns, any other
   * gives way to the spinner) and the label stays; without one, a spinner takes the content's
   * place and the width does not change. A press that returns a promise makes it busy by itself.
   */
  readonly loading?: boolean;
  /** The press. A promise it returns keeps the button busy until it settles. */
  readonly onClick?: (event: MouseEvent<HTMLButtonElement>) => unknown;
  readonly children?: ReactNode;
}

export function Button({
  variant = 'quiet',
  size = 32,
  icon,
  iconEnd,
  fill,
  block,
  loading = false,
  className,
  children,
  disabled,
  onClick,
  ...rest
}: ButtonProps) {
  const glyph = size === 24 ? 14 : 16;
  const { busy, press } = useBusyPress(onClick, loading);
  // A button that carries an icon answers with it; one without hides its content for the spinner.
  const covered = busy && icon === undefined;
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled}
      aria-busy={busy || undefined}
      aria-disabled={busy || undefined}
      className={cx('ui-btn', className)}
      data-variant={variant}
      data-size={size}
      data-fill={fill ? '' : undefined}
      data-block={block ? '' : undefined}
      data-loading={covered ? '' : undefined}
      data-busy={busy ? '' : undefined}
      onClick={press}
    >
      {icon !== undefined && <BusyGlyph name={icon} size={glyph} busy={busy} />}
      {children !== undefined && children !== null && <span className="ui-label">{children}</span>}
      {iconEnd !== undefined && <Icon name={iconEnd} size={glyph} />}
      {covered && <Spinner size={glyph} />}
    </button>
  );
}
