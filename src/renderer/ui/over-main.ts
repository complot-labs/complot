import { type CSSProperties, useRef } from 'react';

/** The area a question is about: the shell marks it (`shell-card`), beside the docked sidebar. */
const MAIN = '[data-main-area]';
/** A workspace (settings, a picture seen large) is over the whole window: what it asks, too. */
const WORKSPACE = '.ui-dialog[data-size="lg"]';

function mainLeft(): number {
  if (document.querySelector(WORKSPACE) !== null) return 0;
  const area = document.querySelector(MAIN);
  return area === null ? 0 : Math.max(0, Math.round(area.getBoundingClientRect().left));
}

/**
 * Where a dialog stands: over the middle of what the main area shows, not of the window. With the
 * sidebar docked the two are half a sidebar apart, and a panel's edges cut across the greeting and
 * the box its question came from. Read once as it opens, and kept while it leaves.
 */
export function useOverMain(open: boolean, workspace = false): CSSProperties | undefined {
  const place = useRef({ open: false, left: 0 });
  if (open && !place.current.open) place.current.left = workspace ? 0 : mainLeft();
  place.current.open = open;
  const { left } = place.current;
  return left === 0 ? undefined : ({ '--main-left': `${left}px` } as CSSProperties);
}
