import { createStore } from '../../../lib/store';

/** What a phone's place is shaped after: the phone itself, border and all, at its true size. */
export interface PhoneShape {
  readonly w: number;
  readonly h: number;
  /** The largest it is drawn; 1 is its true size. */
  readonly most: number;
}

/** The shape of each phone there is, by its leaf. */
export type PhoneShapes = ReadonlyMap<string, PhoneShape>;

/** The room a page of terminals has, in pixels, and the shapes of the phones that stand in it. */
export interface DeskRoom {
  readonly w: number;
  readonly h: number;
  readonly shapes?: PhoneShapes;
}

/** The height of a place's head, in pixels. */
export const HEAD = 34;
/** Between two places. */
export const GAP = 6;

/**
 * What the grid measured last. How many terminals a page takes by itself, and how many of them
 * across, come from it: whoever opens one from outside the grid (the sidebar, the palette) needs
 * no element at hand.
 */
export const gridRoom = createStore<DeskRoom>({ w: 1650, h: 985 });
