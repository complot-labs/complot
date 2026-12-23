import { createStore } from '../../../lib/store';

/** The room a page of terminals has, in pixels. */
export interface DeskRoom {
  readonly w: number;
  readonly h: number;
}

/**
 * What the grid measured last. How many terminals a page takes by itself, and how many of them
 * across, come from it: whoever opens one from outside the grid (the sidebar, the palette) needs
 * no element at hand.
 */
export const gridRoom = createStore<DeskRoom>({ w: 1650, h: 985 });
