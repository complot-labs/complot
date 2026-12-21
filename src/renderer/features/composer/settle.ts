import { MOTION } from '../../styles/motion';

/**
 * Lets something that changed place travel there from where it stood (`x`, `y`: how far away that
 * is, in pixels): the tiles left of a row closing the gap of the one taken out. Nothing travels
 * after a key or with motion reduced, as everywhere (docs/design.md §2.5).
 */
export function settleInto(element: Element, x: number, y: number): void {
  if (x === 0 && y === 0) return;
  const { motion, input } = document.documentElement.dataset;
  if (motion === 'reduce' || input === 'key') return;
  element.animate([{ translate: `${x}px ${y}px` }, { translate: '0 0' }], {
    duration: MOTION.slide,
    easing: getComputedStyle(element).getPropertyValue('--ease-move').trim() || 'ease-out',
  });
}
