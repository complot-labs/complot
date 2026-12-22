/**
 * A field the app fills from the person's words and the person may take over (making an agent:
 * its name, its job, its instructions). It follows the proposal until it is touched; from then on
 * it holds what it had at that moment, and no later proposal writes in it, not even one that was
 * on its way.
 */
export interface Held {
  /** What it holds since it was touched; `null` while it follows the proposal. */
  readonly value: string | null;
  /** The person wrote in it. Until then it still holds what the app proposed. */
  readonly typed: boolean;
}

export const FOLLOWS: Held = { value: null, typed: false };

/** Filled from the start with something the app offers (a ready agent's own name). */
export const offered = (value: string): Held => ({ value, typed: false });

/** What the field shows. */
export const shows = (field: Held, proposal: string): string => field.value ?? proposal;

/** The person comes to it: it keeps the proposal of their words as they stand now. */
export const touched = (field: Held, proposal: string): Held =>
  field.value === null ? { value: proposal, typed: false } : field;

export const written = (value: string): Held => ({ value, typed: true });
