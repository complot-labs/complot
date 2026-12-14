import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { Language } from '../../shared/i18n';
import { useStrings } from '../lib/i18n';
import {
  dateWords,
  dayName,
  dayNumber,
  monthDays,
  monthWords,
  moved,
  plusMonths,
  weekHeads,
} from './date-grid';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { Popover } from './Popover';
import { uiStrings } from './strings';

export interface DateFieldProps {
  /** `YYYY-MM-DD`, a local day. */
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /** The app's language: how the date is written ("December 20", "20 de diciembre"). */
  readonly language: Language;
  readonly label?: string;
  readonly labelledBy?: string;
  /** The first day that can be picked, `YYYY-MM-DD`. */
  readonly min?: string;
  readonly size?: 28 | 32;
  readonly id?: string;
  readonly disabled?: boolean;
  /** Names the field for whoever reads the page (`data-field`). */
  readonly field?: string;
}

const today = (): string => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/**
 * A date written the way the app writes dates everywhere else ("December 20", "20 de
 * diciembre"), never the system's own field. It opens a month to pick from, by pointer or by
 * keys: the arrows move a day or a week, Page Up and Page Down a month, Home and End the
 * week's ends, Enter picks.
 */
export function DateField({
  value,
  onValueChange,
  language,
  label,
  labelledBy,
  min,
  size = 28,
  id,
  disabled,
  field,
}: DateFieldProps) {
  const u = useStrings(uiStrings);
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState(value);
  const grid = useRef<HTMLTableSectionElement>(null);
  const year = new Date().getFullYear();
  const now = today();

  useEffect(() => {
    if (open) setFocus(value);
  }, [open, value]);
  // The focused day takes the focus whenever it moves (and when the month opens).
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLElement>(`[data-date="${focus}"]`)?.focus(),
    );
    return () => cancelAnimationFrame(frame);
  }, [open, focus]);

  const pick = (date: string): void => {
    if (min !== undefined && date < min) return;
    onValueChange(date);
    setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>): void => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(focus);
      return;
    }
    const next = moved(focus, event.key);
    if (next === null) return;
    event.preventDefault();
    setFocus(min !== undefined && next < min ? min : next);
  };
  const month = focus.slice(0, 7);

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side="bottom"
      align="start"
      title={label ?? monthWords(focus, language)}
      hideTitle
      className="ui-date-pop"
      trigger={
        <button
          type="button"
          id={id}
          className="ui-input ui-date-field"
          data-size={size}
          data-field={field}
          disabled={disabled}
          aria-label={
            label === undefined ? undefined : `${label}: ${dateWords(value, language, year)}`
          }
          aria-labelledby={labelledBy}
          aria-haspopup="dialog"
        >
          <span className="ui-date-text">{dateWords(value, language, year)}</span>
          <Icon name="calendar" size={14} />
        </button>
      }
    >
      <div className="ui-date-head">
        <span className="ui-date-month" aria-live="polite">
          {monthWords(focus, language)}
        </span>
        <IconButton
          size={24}
          icon="chevron-left"
          label={u.previousMonth}
          disabled={
            min !== undefined && plusMonths(`${month}-01`, -1).slice(0, 7) < min.slice(0, 7)
          }
          onClick={() => setFocus(plusMonths(focus, -1))}
        />
        <IconButton
          size={24}
          icon="chevron-right"
          label={u.nextMonth}
          onClick={() => setFocus(plusMonths(focus, 1))}
        />
      </div>
      <table
        className="ui-date-grid"
        aria-label={monthWords(focus, language)}
        onKeyDown={onKeyDown}
      >
        <thead>
          <tr>
            {weekHeads(language).map((head, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the week's seven columns
              <th key={index} className="ui-date-weekday" scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody ref={grid}>
          {monthDays(focus).map((week) => (
            <tr key={week[0]}>
              {week.map((date) => {
                const out = date.slice(0, 7) !== month;
                const before = min !== undefined && date < min;
                return (
                  <td key={date}>
                    <button
                      type="button"
                      className="ui-date-day"
                      data-date={date}
                      data-out={out ? '' : undefined}
                      data-today={date === now ? '' : undefined}
                      aria-pressed={date === value}
                      aria-disabled={before || undefined}
                      aria-label={dayName(date, language)}
                      tabIndex={date === focus ? 0 : -1}
                      onClick={() => {
                        setFocus(date);
                        pick(date);
                      }}
                    >
                      {dayNumber(date)}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Popover>
  );
}
