import type { DeskZone } from './props';

/** What the keys do on the screen of terminals. */
export interface GridKeys {
  /** To the terminal on that side. */
  readonly go: (zone: DeskZone) => void;
  /** A new one on that side of the one with the keys. */
  readonly split: (zone: DeskZone) => void;
  readonly close: () => void;
  readonly fullSize: () => void;
  /** So many pages on. */
  readonly turn: (by: 1 | -1) => void;
  /** The terminal with the keys, so many pages on; past the last, to a page of its own. */
  readonly carry: (by: 1 | -1) => void;
}

let here: { readonly root: HTMLElement; readonly keys: GridKeys } | null = null;

/** The grid on screen answers the shortcuts. Returns the undo. */
export function answerKeys(root: HTMLElement, keys: GridKeys): () => void {
  const mine = { root, keys };
  here = mine;
  return () => {
    if (here === mine) here = null;
  };
}

/**
 * Whether the keys are in the grid: in one of its places, or nowhere at all while it is on
 * screen. In the side panel, the sidebar or a field they are not, and the same chord does there
 * what it does there.
 */
export function gridHasKeys(): boolean {
  if (here === null) return false;
  const active = document.activeElement;
  if (active === null || active === document.body) {
    return here.root.checkVisibility({ visibilityProperty: true });
  }
  return here.root.contains(active);
}

export function withGrid(run: (keys: GridKeys) => void): void {
  if (here !== null) run(here.keys);
}
