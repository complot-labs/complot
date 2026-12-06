import { type RefObject, useEffect, useRef } from 'react';
import { useStrings } from '../../../lib/i18n';
import { IconButton } from '../../../ui/IconButton';
import { SearchField } from '../../../ui/SearchField';
import type { Side } from '../../../ui/Tooltip';
import { dockStrings } from '../strings';
import { type FindRowCount, findCountWords } from './find-count';

export interface FindBarProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onNext: () => void;
  readonly onPrevious: () => void;
  readonly onClose: () => void;
  /**
   * Which match is selected and how many there are; null when the tab cannot
   * count them. `more`: counting stopped at `total`, there are more. `active` is
   * null when no match is selected, or the selected one lies past the count.
   */
  readonly count?: FindRowCount | null;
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
  const counted = value === '' ? null : findCountWords(count, notFound, s);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [field]);

  return (
    <search className="dock-find">
      <SearchField
        ref={field}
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
      {counted !== null && (
        <span className="dock-find-count" aria-live="polite">
          {counted}
        </span>
      )}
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
