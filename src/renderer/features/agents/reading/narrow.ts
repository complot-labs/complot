import { type RefObject, useLayoutEffect } from 'react';

/** Rows that name a target and carry a note ("Allowed once · Asked 5 times", "· 6 times"). */
const ROWS = '.th-row:has(> .th-row-target):has(> .th-row-note)';

/**
 * Under 420 px a step row puts what it names on a second line (agents.css). Its note stays
 * beside the name when it fits there; when it does not (a longer language, a narrow column),
 * it goes to the end of the second line, after the target, which then gives way at its end
 * (its whole words on hover): two lines at most, and the count is never dropped. Measured
 * here, because whether words fit is only known once they are laid out; measured again when
 * the rows change size.
 */
export function useNoteUnder(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const root = ref.current;
    if (root === null) return;
    const place = (): void => {
      for (const row of root.querySelectorAll<HTMLElement>(ROWS)) {
        row.removeAttribute('data-note-under');
        const name = row.querySelector<HTMLElement>(':scope > .th-row-name');
        const note = row.querySelector<HTMLElement>(':scope > .th-row-note');
        if (name === null || note === null) continue;
        // Wrapped under the name: its top is below the name's.
        if (note.getBoundingClientRect().top > name.getBoundingClientRect().top + 2) {
          row.setAttribute('data-note-under', '');
        }
      }
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(root);
    return () => watch.disconnect();
  });
}
