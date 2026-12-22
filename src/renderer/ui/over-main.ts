import { type CSSProperties, useRef } from 'react';

/** The area a question is about: the shell marks it (`shell-card`), beside the docked sidebar. */
const MAIN = '[data-main-area]';
/** A workspace (settings, a picture seen large) is over the whole window: what it asks, too. */
const WORKSPACE = '.ui-dialog[data-size="lg"]';

/** What a dialog keeps free at both of its sides, together (floating.css). */
const MARGINS = 48;
/** A question's width; a small form and the palette take 560 (tokens.css). */
export const QUESTION_WIDTH = 400;
export const FORM_WIDTH = 560;

export interface Sides {
  readonly left: number;
  readonly right: number;
}
const WHOLE: Sides = { left: 0, right: 0 };

/**
 * The sides given back to a dialog the main area has no room for: over the sidebar, as far as it
 * needs and no further. In a narrow window with the sidebar docked its foot, with its button, ran
 * off the window's edge.
 */
export function withRoom({ left, right }: Sides, windowWidth: number, width: number): Sides {
  const lacks = Math.min(width, windowWidth - MARGINS) + MARGINS - (windowWidth - left - right);
  if (lacks <= 0) return { left, right };
  const fromLeft = Math.min(left, lacks);
  return { left: left - fromLeft, right: right - Math.min(right, lacks - fromLeft) };
}

/** What the window keeps at each side of the main area: the sidebar, and the card's own gap. */
function mainSides(width: number): Sides {
  const area = document.querySelector(MAIN);
  if (area === null || document.querySelector(WORKSPACE) !== null) return WHOLE;
  const box = area.getBoundingClientRect();
  const sides = {
    left: Math.max(0, Math.round(box.left)),
    right: Math.max(0, Math.round(window.innerWidth - box.right)),
  };
  return withRoom(sides, window.innerWidth, width);
}

/**
 * Where a dialog stands: over the middle of what the main area shows, not of the window. With the
 * sidebar docked the two are half a sidebar apart, and a panel's edges cut across the greeting and
 * the box its question came from. And a little above it, at the eye's own middle: on a new thread
 * it then covers the greeting whole instead of cutting the mark in two. Read once as it opens, and
 * kept while it leaves. `width`: how wide it wants to be; `null` for a workspace, which stands over
 * the whole window.
 */
export function useOverMain(
  open: boolean,
  width: number | null = QUESTION_WIDTH,
): CSSProperties | undefined {
  const place = useRef({ open: false, sides: WHOLE });
  if (open && !place.current.open) place.current.sides = width === null ? WHOLE : mainSides(width);
  place.current.open = open;
  if (width === null) return undefined;
  const { left, right } = place.current.sides;
  return {
    '--main-left': `${left}px`,
    '--main-right': `${right}px`,
    '--question-lift': 'var(--question-rise)',
  } as CSSProperties;
}
