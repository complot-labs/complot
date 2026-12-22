import { type SyntheticEvent, useLayoutEffect, useRef, useState } from 'react';
import { FOLLOWS, type Held, offered, shows, touched, written } from './proposed';

type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * A proposed field (`proposed.ts`) and what its input needs. Coming to it, by a press or by the
 * keyboard, selects the whole of what the app proposed, so what is typed takes its place; a
 * second press places the caret in it.
 */
export function useProposed(
  /** What the words propose now, or as they last rested. */
  proposal: string,
  /** What they propose at this very moment: what the field keeps when it is touched. */
  now: () => string,
  start: string | null = null,
) {
  const [field, setField] = useState<Held>(() => (start === null ? FOLLOWS : offered(start)));
  /** The press that is under way brought the focus. */
  const pressed = useRef(false);
  /** To select once what it keeps is drawn. */
  const select = useRef<Field | null>(null);
  useLayoutEffect(() => {
    select.current?.select();
    select.current = null;
  });
  return {
    field,
    value: shows(field, proposal),
    props: {
      onPointerDown: (event: SyntheticEvent<Field>): void => {
        pressed.current = document.activeElement !== event.currentTarget;
      },
      onFocus: (event: SyntheticEvent<Field>): void => {
        if (!field.typed && !pressed.current) {
          if (field.value === null) select.current = event.currentTarget;
          else event.currentTarget.select();
        }
        setField((before) => touched(before, now()));
      },
      // The press ends with the caret where the pointer was: the whole is selected after it,
      // unless the person dragged over a part.
      onClick: (event: SyntheticEvent<Field>): void => {
        const input = event.currentTarget;
        const whole =
          pressed.current && !field.typed && input.selectionStart === input.selectionEnd;
        pressed.current = false;
        if (whole) input.select();
      },
      onChange: (event: SyntheticEvent<Field>): void =>
        setField(written(event.currentTarget.value)),
    },
  };
}
