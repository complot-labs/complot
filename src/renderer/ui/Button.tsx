import type { ComponentProps, ReactNode } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { Spinner } from './Spinner';

export type ButtonVariant = 'quiet' | 'primary' | 'outline' | 'danger' | 'warn';
export type ButtonSize = 24 | 28 | 32 | 36;

export interface ButtonProps extends ComponentProps<'button'> {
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
  /** Shows a spinner in place of the content and ignores presses; the width does not change. */
  readonly loading?: boolean;
  readonly children?: ReactNode;
}

export function Button({
  variant = 'quiet',
  size = 32,
  icon,
  iconEnd,
  fill,
  block,
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  const glyph = size === 24 ? 14 : 16;
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      className={cx('ui-btn', className)}
      data-variant={variant}
      data-size={size}
      data-fill={fill ? '' : undefined}
      data-block={block ? '' : undefined}
      data-loading={loading ? '' : undefined}
      onClick={loading ? undefined : rest.onClick}
    >
      {icon !== undefined && <Icon name={icon} size={glyph} />}
      {children !== undefined && children !== null && <span className="ui-label">{children}</span>}
      {iconEnd !== undefined && <Icon name={iconEnd} size={glyph} />}
      {loading && <Spinner size={glyph} />}
    </button>
  );
}
