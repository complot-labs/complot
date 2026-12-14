import { type KeyboardEvent, useEffect, useState } from 'react';
import { clockTime, type Language } from '../../shared/i18n';
import { Input } from './Input';

export interface TimeFieldProps {
  /** `HH:mm`, 24 hours. */
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  /** The app's language: how the time is written ("9:00 am", "9:00"). */
  readonly language: Language;
  readonly label?: string;
  readonly labelledBy?: string;
  readonly size?: 28 | 32;
  readonly id?: string;
  readonly disabled?: boolean;
  /** Minutes one arrow key moves it. */
  readonly step?: number;
}

const pad = (value: number): string => String(value).padStart(2, '0');

/** `HH:mm` as the language writes a time of day. */
export function timeWords(value: string, language: Language): string {
  const [hours, minutes] = value.split(':').map(Number);
  if (hours === undefined || minutes === undefined || Number.isNaN(hours + minutes)) return value;
  return clockTime(new Date(2000, 0, 1, hours, minutes), language);
}

/**
 * A time as a person types it: "9", "9:30", "930", "9:30 pm", "9 p. m.", "21:30", "21 h".
 * `HH:mm`, or `null` when it is not a time.
 */
export function readTime(text: string): string | null {
  const match =
    /^\s*(\d{1,2})(?:[:.h]?(\d{2}))?\s*(?:(a|p)\.?\s?m?\.?|h|hs)?\s*$/i.exec(text.trim()) ?? null;
  if (match === null) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const half = match[3]?.toLowerCase();
  if (minute > 59) return null;
  if (half !== undefined) {
    if (hour < 1 || hour > 12) return null;
    if (half === 'p' && hour < 12) hour += 12;
    if (half === 'a' && hour === 12) hour = 0;
  } else if (hour > 23) return null;
  return `${pad(hour)}:${pad(minute)}`;
}

function stepped(value: string, minutes: number): string {
  const [hours = 0, mins = 0] = value.split(':').map(Number);
  const total = (((hours * 60 + mins + minutes) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/**
 * A time of day written the way the app writes times everywhere else ("9:00 am" in English,
 * "9:00" in Spanish), not the system's own field. Typed freely and read when the field is left
 * or Enter is pressed; Up and Down move it by `step` minutes. What cannot be read goes back to
 * the last time.
 */
export function TimeField({
  value,
  onValueChange,
  language,
  label,
  labelledBy,
  size = 28,
  id,
  disabled,
  step = 15,
}: TimeFieldProps) {
  const [text, setText] = useState(() => timeWords(value, language));
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(timeWords(value, language));
    setBad(false);
  }, [value, language]);

  const commit = (): void => {
    const read = readTime(text);
    if (read === null) {
      setText(timeWords(value, language));
      setBad(false);
      return;
    }
    setText(timeWords(read, language));
    setBad(false);
    if (read !== value) onValueChange(read);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      commit();
      return;
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    const base = readTime(text) ?? value;
    const next = stepped(base, event.key === 'ArrowUp' ? step : -step);
    setText(timeWords(next, language));
    onValueChange(next);
  };

  return (
    <Input
      size={size}
      id={id}
      value={text}
      disabled={disabled}
      invalid={bad}
      inputMode="text"
      className="ui-time-field"
      aria-label={label}
      aria-labelledby={labelledBy}
      onChange={(event) => {
        setText(event.currentTarget.value);
        setBad(
          event.currentTarget.value.trim() !== '' && readTime(event.currentTarget.value) === null,
        );
      }}
      onBlur={commit}
      onKeyDown={onKeyDown}
    />
  );
}
