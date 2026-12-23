/** What a phone's keyboard did to a field, as what the page's own field has to do. */

export interface Typed {
  /** Letters to take away before the caret, then what to write there. */
  readonly remove: number;
  readonly text: string;
}
export const NOTHING: Typed = { remove: 0, text: '' };

/** A letter as a keyboard takes it away: a face with its color is one. */
const letters = (text: string): string[] => [...text];

/** What changed at the end of a field: a word a keyboard corrected is taken away and written anew. */
export function changeOf(before: string, now: string): Typed {
  const a = letters(before);
  const b = letters(now);
  let same = 0;
  while (same < a.length && same < b.length && a[same] === b[same]) same++;
  return { remove: a.length - same, text: b.slice(same).join('') };
}

/** Two changes that wait for the road, as one. */
export function joined(first: Typed, then: Typed): Typed {
  const kept = letters(first.text);
  const taken = Math.min(kept.length, then.remove);
  return {
    remove: first.remove + then.remove - taken,
    text: kept.slice(0, kept.length - taken).join('') + then.text,
  };
}

/** The part of a change that one message may carry, and what is left for the next. */
export function parted(
  typed: Typed,
  most: { readonly text: number; readonly remove: number },
): readonly [Typed, Typed] {
  const remove = Math.min(typed.remove, most.remove);
  // Nothing is written until all that has to go is gone.
  let text = typed.remove > remove ? '' : typed.text.slice(0, most.text);
  // Never half of a letter made of two.
  if (/[\uD800-\uDBFF]$/.test(text) && text.length < typed.text.length) text = text.slice(0, -1);
  return [
    { remove, text },
    { remove: typed.remove - remove, text: typed.text.slice(text.length) },
  ];
}
