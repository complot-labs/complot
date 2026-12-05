import type { ComponentProps, ReactNode } from 'react';
import { useStrings } from '../lib/i18n';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { uiStrings } from './strings';

export type Tone = 'neutral' | 'ok' | 'bad' | 'warn' | 'busy' | 'accent';

export interface BadgeProps {
  /** Neutral, or a state color in its soft form. */
  readonly tone?: Tone;
  readonly icon?: IconName;
  readonly children: ReactNode;
  readonly className?: string;
}

/** 20 px, radius 6, micro type. A count, a state, a verb that waits for the person. */
export function Badge({ tone = 'neutral', icon, children, className }: BadgeProps) {
  return (
    <span className={cx('ui-badge', className)} data-tone={tone}>
      {icon !== undefined && <Icon name={icon} size={12} />}
      <span className="ui-label">{children}</span>
    </span>
  );
}

export interface ChipProps extends Omit<ComponentProps<'button'>, 'children'> {
  readonly icon?: IconName;
  /** A custom leading glyph (a provider mark, a thumbnail). */
  readonly leading?: ReactNode;
  readonly children: ReactNode;
  /** Shows a remove glyph and calls this when it is pressed. */
  readonly onRemove?: () => void;
  readonly pressed?: boolean;
}

/** 24 px. An attachment, a filter, a mention: something that was added and can be taken away. */
export function Chip({
  icon,
  leading,
  children,
  onRemove,
  pressed,
  className,
  onClick,
  ...rest
}: ChipProps) {
  const s = useStrings(uiStrings);
  const content = (
    <>
      {leading}
      {icon !== undefined && <Icon name={icon} size={14} />}
      <span className="ui-label">{children}</span>
    </>
  );
  if (onClick !== undefined && onRemove === undefined) {
    return (
      <button
        type="button"
        {...rest}
        onClick={onClick}
        aria-pressed={pressed}
        className={cx('ui-chip', className)}
      >
        {content}
      </button>
    );
  }
  return (
    <span className={cx('ui-chip', className)}>
      {content}
      {onRemove !== undefined && (
        <button type="button" className="ui-chip-remove" aria-label={s.remove} onClick={onRemove}>
          <Icon name="x" size={12} />
        </button>
      )}
    </span>
  );
}
