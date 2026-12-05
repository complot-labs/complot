import { type RefObject, useEffect, useRef } from 'react';
import { useStrings } from '../../../lib/i18n';
import { IconButton } from '../../../ui/IconButton';
import { Input } from '../../../ui/Input';
import type { Side } from '../../../ui/Tooltip';
import { dockStrings } from '../strings';

export interface FindBarProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onNext: () => void;
  readonly onPrevious: () => void;
  readonly onClose: () => void;
  /**
   * Which match is selected and how many there are; null when the tab cannot
   * count them. `more`: counting stopped at `total`, there are more.
   */
  readonly count?: {
    readonly active: number;
    readonly total: number;
    readonly more?: boolean;
  } | null;
  /** Something was searched and nothing matched. */
  readonly notFound?: boolean;
  readonly inputRef?: RefObject<HTMLInputElement | null>;
  /** Where the tooltips of its controls open; `top` when a page lies right under the row. */
  readonly tooltipSide?: Side;
}

/**
 * The find row every tab shares: a field, the count, previous and next.
 * Enter goes to the next match, Shift+Enter to the previous, Escape closes.
 */
export function FindBar({
  value,
  onChange,
  onNext,
  onPrevious,
  onClose,
  count = null,
  notFound = false,
  inputRef,
  tooltipSide = 'bottom',
}: FindBarProps) {
  const s = useStrings(dockStrings);
  const own = useRef<HTMLInputElement>(null);
  const field = inputRef ?? own;

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [field]);

  return (
    <search className="dock-find">
      <Input
        ref={field}
        size={28}
        icon="search"
        placeholder={s.find}
        aria-label={s.find}
        value={value}
        invalid={notFound}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) onPrevious();
            else onNext();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      />
      {value !== '' && (count !== null || notFound) ? (
        <span className="dock-find-count" aria-live="polite">
          {count !== null && count.total > 0
            ? s.matchCount(count.active, count.more === true ? `${count.total}+` : count.total)
            : s.noMatches}
        </span>
      ) : null}
      <IconButton
        label={s.previousMatch}
        icon="chevron-up"
        keys="Shift+Enter"
        tooltipSide={tooltipSide}
        onClick={onPrevious}
      />
      <IconButton
        label={s.nextMatch}
        icon="chevron-down"
        keys="Enter"
        tooltipSide={tooltipSide}
        onClick={onNext}
      />
      <IconButton
        label={s.closeFind}
        icon="x"
        keys="Esc"
        tooltipSide={tooltipSide}
        onClick={onClose}
      />
    </search>
  );
}
