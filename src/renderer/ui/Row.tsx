import { type KeyboardEvent, type MouseEvent, type ReactNode, useRef, useState } from 'react';
import { cx } from './cx';
import { Icon, type IconName } from './Icon';
import { Tooltip } from './Tooltip';
import { splitMiddle } from './truncate';

export interface RowProps {
  /** The leading 16 px slot: an icon… */
  readonly icon?: IconName;
  /** …or anything else that fits it (a state glyph, a provider mark, a face). */
  readonly leading?: ReactNode;
  /** One line; it truncates with an ellipsis. */
  readonly title: ReactNode;
  /** The one trailing slot: a time, a count, or actions. */
  readonly trailing?: ReactNode;
  /** Trailing actions that appear only under the pointer or with focus inside the row. */
  readonly actions?: ReactNode;
  readonly selected?: boolean;
  readonly disabled?: boolean;
  /** Pressing the row. Without it the row is plain content. */
  readonly onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** 28 in sidebars (default), 30 in denser pickers. */
  readonly size?: 28 | 30;
  readonly className?: string;
}

/**
 * A list row: a leading slot, a title that truncates, one trailing slot.
 * Rest is `--text-2`; hover `--fill-1`; selected `--fill-2` and `--text`.
 * Rows never move or scale.
 */
export function Row({
  icon,
  leading,
  title,
  trailing,
  actions,
  selected,
  disabled,
  onClick,
  size = 28,
  className,
}: RowProps) {
  const lead =
    leading !== undefined || icon !== undefined ? (
      <span className="ui-row-lead">{leading ?? (icon && <Icon name={icon} />)}</span>
    ) : null;
  const body = (
    <>
      {lead}
      <span className="ui-row-title">{title}</span>
    </>
  );
  return (
    <div
      className={cx('ui-row', className)}
      data-size={size}
      data-selected={selected ? '' : undefined}
      data-interactive={onClick ? '' : undefined}
      aria-disabled={disabled || undefined}
    >
      {onClick ? (
        <button
          type="button"
          className="ui-row-hit"
          aria-current={selected ? 'true' : undefined}
          disabled={disabled}
          onClick={onClick}
        >
          {body}
        </button>
      ) : (
        <span className="ui-row-hit">{body}</span>
      )}
      {trailing !== undefined && <span className="ui-row-trail">{trailing}</span>}
      {actions !== undefined && <span className="ui-row-trail ui-row-reveal">{actions}</span>}
    </div>
  );
}

export interface ListProps {
  readonly children: ReactNode;
  /** Names the list for assistive technology. */
  readonly label?: string;
  readonly labelledBy?: string;
  readonly className?: string;
}

/** A column of rows. Up and Down move between them; Home and End jump to the ends. */
export function List({ children, label, labelledBy, className }: ListProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const key = event.key;
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return;
    const target = event.target as HTMLElement;
    if (!target.classList.contains('ui-row-hit')) return;
    const hits = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('button.ui-row-hit:enabled'),
    ];
    const at = hits.indexOf(target);
    const next =
      key === 'Home'
        ? hits[0]
        : key === 'End'
          ? hits.at(-1)
          : hits[at + (key === 'ArrowDown' ? 1 : -1)];
    if (next === undefined) return;
    event.preventDefault();
    next.focus();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: rows are not always list items; the group only carries the arrow keys
    <div
      role="group"
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cx('ui-list', className)}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}

export interface MiddleTruncateProps {
  /** A path, a branch name, a model name. */
  readonly text: string;
  /** How many characters of the end always stay visible. */
  readonly keep?: number;
  readonly className?: string;
}

/** Keeps both ends of a long value; the full value is in the tooltip, only when something was cut. */
export function MiddleTruncate({ text, keep = 12, className }: MiddleTruncateProps) {
  const [head, tail] = splitMiddle(text, keep);
  const element = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const measure = (): void => {
    const first = element.current?.firstElementChild;
    setCut(first instanceof HTMLElement && first.scrollWidth > first.clientWidth);
  };
  return (
    <Tooltip label={text} disabled={!cut}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the handlers only measure whether the text was cut */}
      <span
        ref={element}
        className={cx('ui-mid', className)}
        onPointerEnter={measure}
        onFocus={measure}
      >
        <span className="ui-mid-head">{head}</span>
        {tail !== '' && <span className="ui-mid-tail">{tail}</span>}
      </span>
    </Tooltip>
  );
}
