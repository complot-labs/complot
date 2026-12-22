import { type CSSProperties, useRef } from 'react';

/** The area a question is about: the shell marks it (`shell-card`), beside the docked sidebar. */
const MAIN = '[data-main-area]';
/** A workspace (settings, a picture seen large) is over the whole window: what it asks, too. */
const WORKSPACE = '.ui-dialog[data-size="lg"]';

interface Sides {
  readonly left: number;
  readonly right: number;
}
const WHOLE: Sides = { left: 0, right: 0 };

/** What the window keeps at each side of the main area: the sidebar, and the card's own gap. */
function mainSides(): Sides {
  const area = document.querySelector(MAIN);
  if (area === null || document.querySelector(WORKSPACE) !== null) return WHOLE;
  const box = area.getBoundingClientRect();
  return {
    left: Math.max(0, Math.round(box.left)),
    right: Math.max(0, Math.round(window.innerWidth - box.right)),
  };
}

/**
 * Where a dialog stands: over the middle of what the main area shows, not of the window. With the
 * sidebar docked the two are half a sidebar apart, and a panel's edges cut across the greeting and
 * the box its question came from. And a little above it, at the eye's own middle: on a new thread
 * it then covers the greeting whole instead of cutting the mark in two. Read once as it opens, and
 * kept while it leaves.
 */
export function useOverMain(open: boolean, workspace = false): CSSProperties | undefined {
  const place = useRef({ open: false, sides: WHOLE });
  if (open && !place.current.open) place.current.sides = workspace ? WHOLE : mainSides();
  place.current.open = open;
  if (workspace) return undefined;
  const { left, right } = place.current.sides;
  return {
    '--main-left': `${left}px`,
    '--main-right': `${right}px`,
    '--question-lift': 'var(--question-rise)',
  } as CSSProperties;
}
