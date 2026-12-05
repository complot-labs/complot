import { useEffect, useRef, useState } from 'react';

export interface InlineEditProps {
  readonly value: string;
  /** Names the field: "Rename". */
  readonly label: string;
  /** Called with the new text; never with an empty or unchanged one. */
  readonly onCommit: (text: string) => void;
  /** Called exactly once when the editing ends, committed or not. */
  readonly onDone: () => void;
  readonly className?: string;
}

/** The menu that asked for the rename gives the focus back to its row a moment after it closes. */
const SETTLE_MS = 200;

/** A name edited where it stands: Enter or leaving the field keeps it, Escape does not. */
export function InlineEdit({ value, label, onCommit, onDone, className }: InlineEditProps) {
  const [text, setText] = useState(value);
  const field = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  const born = useRef(0);

  useEffect(() => {
    born.current = performance.now();
    const frame = requestAnimationFrame(() => {
      field.current?.focus();
      field.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const end = (keep: boolean): void => {
    if (ended.current) return;
    ended.current = true;
    const next = text.trim();
    if (keep && next !== '' && next !== value) onCommit(next);
    onDone();
  };

  return (
    <input
      ref={field}
      className={className === undefined ? 'code-inline-edit' : `code-inline-edit ${className}`}
      aria-label={label}
      value={text}
      maxLength={200}
      spellCheck={false}
      onChange={(event) => setText(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          end(true);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          end(false);
        }
      }}
      onBlur={() => {
        // The focus was taken back by what opened the edit: take it again.
        if (performance.now() - born.current < SETTLE_MS) {
          requestAnimationFrame(() => field.current?.focus());
          return;
        }
        end(true);
      }}
    />
  );
}
