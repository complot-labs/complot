import { useEffect, useRef } from 'react';
import { stemEnd } from './tree';

export interface NameFieldProps {
  /** The name it starts with: the current one for a rename, nothing for a new entry. */
  readonly initial: string;
  /** Names the field for assistive technology. */
  readonly label: string;
  /** Enter. True when the name was taken and the field goes away; false keeps it for another try. */
  readonly onCommit: (name: string) => boolean;
  /** Escape, or the field lost the focus: nothing changes. */
  readonly onCancel: () => void;
}

/**
 * A field that was asked for from a menu appears while that menu is still
 * closing, and the menu hands the focus back to the tree when it is gone. For
 * this long after it appears the field takes the focus again.
 */
const HOLD_MS = 400;

/**
 * The name of a row, being typed in place. A rename starts with everything
 * before the extension selected.
 */
export function NameField({ initial, label, onCommit, onCancel }: NameFieldProps) {
  const field = useRef<HTMLInputElement>(null);
  /** Set once the field is on its way out, so the blur that follows is not a second answer. */
  const over = useRef(false);
  const born = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the selection is set once, when the field appears
  useEffect(() => {
    const input = field.current;
    if (input === null) return;
    born.current = performance.now();
    let frame = 0;
    const hold = (): void => {
      if (over.current) return;
      if (document.activeElement !== input) input.focus();
      if (performance.now() - born.current < HOLD_MS) frame = requestAnimationFrame(hold);
    };
    input.focus();
    input.setSelectionRange(0, stemEnd(initial));
    frame = requestAnimationFrame(hold);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <input
      ref={field}
      type="text"
      className="df-field"
      defaultValue={initial}
      aria-label={label}
      spellCheck={false}
      autoComplete="off"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          // Taking the name may move the focus away at once: that blur is not a cancel.
          over.current = true;
          if (!onCommit(event.currentTarget.value)) over.current = false;
        } else if (event.key === 'Escape') {
          event.preventDefault();
          over.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (over.current || performance.now() - born.current < HOLD_MS) return;
        over.current = true;
        onCancel();
      }}
    />
  );
}
