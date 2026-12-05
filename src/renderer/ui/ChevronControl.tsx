import type { ComponentProps, ReactNode } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';

export interface ChevronControlProps extends Omit<ComponentProps<'button'>, 'children'> {
  /** A provider mark or another glyph before the word. */
  readonly mark?: ReactNode;
  readonly icon?: IconName;
  /** The current value, in the words of whatever reports it. Omit for the glyph-only form. */
  readonly label?: ReactNode;
  /** A quieter second word (an effort level beside a model). */
  readonly detail?: ReactNode;
  readonly size?: 24 | 28;
  /** `meta`: the smaller, quieter type of a foot, at the same height. Default `ui`. */
  readonly text?: 'ui' | 'meta';
  /** Without the chevron the control is only its mark; use that below 420 px. */
  readonly chevron?: boolean;
  /** The current value is a state worth seeing: `warn` widens access, `bad` removes the limits. */
  readonly tone?: 'warn' | 'bad';
}

/**
 * A word (or a mark plus a word) followed by a 12 px chevron. No box. It opens
 * a menu: pass it as the `trigger` of `Menu` or `Select`. This is the control
 * for model, effort, mode, branch and workspace.
 */
export function ChevronControl({
  mark,
  icon,
  label,
  detail,
  size = 28,
  text = 'ui',
  chevron = true,
  tone,
  className,
  ...rest
}: ChevronControlProps) {
  const small = size === 24 || text === 'meta';
  return (
    <button
      type="button"
      {...rest}
      className={cx('ui-chev', className)}
      data-size={size}
      data-text={text === 'meta' ? 'meta' : undefined}
      data-tone={tone}
    >
      {mark}
      {icon !== undefined && <Icon name={icon} size={small ? 14 : 16} />}
      {label !== undefined && <span className="ui-chev-label">{label}</span>}
      {detail !== undefined && <span className="ui-chev-detail">{detail}</span>}
      {chevron && <Icon name="chevron-down" size={12} className="ui-chev-arrow" />}
    </button>
  );
}
