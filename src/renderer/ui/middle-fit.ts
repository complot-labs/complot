/**
 * Cuts a middle-truncated value by measure. The browser's own ellipsis stops at a whole
 * character, so whatever of the box that character did not fill stays blank between the dots
 * and the tail. Here the longest beginning that fits beside the dots is found from the text's
 * own layout, the rest is clipped, the dots are placed where it ends and the tail is drawn
 * flush after them.
 *
 * Nothing here changes layout: the whole value stays in the box that the row sized, and what
 * is written back (a clip, the place of the dots, a shift of the tail) only paints. So a
 * measurement never causes another, and a row can be measured every time its box changes.
 * Every number written is a ratio, so a surface that is scaled while it opens gets the same
 * cut as one at rest.
 *
 * The structure this reads (`MiddleTruncate` in Row.tsx):
 *
 *   .ui-mid > .ui-mid-head > (.ui-mid-text > text) + .ui-mid-dots
 *           > .ui-mid-tail
 */

/** The longest beginning, in characters, whose width beside the dots stays within `room`. */
export function longestFit(
  length: number,
  room: number,
  dots: number,
  widthOf: (count: number) => number,
): number {
  let low = 0;
  let high = length;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (widthOf(middle) + dots <= room) low = middle;
    else high = middle - 1;
  }
  return low;
}

const fits = new Map<Element, () => void>();
let observer: ResizeObserver | undefined;
let fontsWatched = false;

function clear(root: HTMLElement): void {
  if (!root.hasAttribute('data-cut')) return;
  root.removeAttribute('data-cut');
  root.style.removeProperty('--mid-cut');
  root.style.removeProperty('--mid-at');
  root.style.removeProperty('--mid-slack');
}

export function fitMiddle(root: HTMLElement): void {
  const head = root.firstElementChild;
  const text = head?.firstElementChild;
  const dots = text?.nextElementSibling;
  const tail = head?.nextElementSibling;
  const node = text?.firstChild;
  if (!(head instanceof HTMLElement) || !(text instanceof HTMLElement)) return;
  if (!(dots instanceof HTMLElement) || !(node instanceof Text)) return;
  const room = head.getBoundingClientRect().width;
  const full = text.getBoundingClientRect().width;
  if (room <= 0 || full <= 0 || full <= room + 0.25) {
    clear(root);
    return;
  }
  const dotsWidth = dots.getBoundingClientRect().width;
  const range = document.createRange();
  range.setStart(node, 0);
  const widthOf = (count: number): number => {
    range.setEnd(node, count);
    return range.getBoundingClientRect().width;
  };
  let count = longestFit(node.length, room, dotsWidth, widthOf);
  // Never between the two halves of one character, and never dots after a blank.
  const value = node.data;
  const low = (at: number): boolean => {
    const code = value.charCodeAt(at);
    return code >= 0xdc00 && code <= 0xdfff;
  };
  if (count > 0 && count < value.length && low(count)) count--;
  // A value cut between words (`data-words`) never ends on a stop either: "tickets.…" reads
  // as four dots.
  const loose = root.hasAttribute('data-words') ? /[\s.,:;·/-]/u : /\s/u;
  while (count > 0 && loose.test(value[count - 1] ?? '')) count--;
  const shown = count === 0 ? 0 : widthOf(count);
  const slack = Math.max(0, room - shown - dotsWidth);
  const tailWidth = tail instanceof HTMLElement ? tail.getBoundingClientRect().width : 0;
  root.setAttribute('data-cut', '');
  root.style.setProperty('--mid-cut', String(shown / full));
  root.style.setProperty('--mid-at', String(shown / room));
  root.style.setProperty('--mid-slack', tailWidth > 0 ? String(slack / tailWidth) : '0');
}

/** Measures now and again whenever the box of the value's beginning changes, until the returned function runs. */
export function watchMiddle(root: HTMLElement): () => void {
  const head = root.firstElementChild;
  if (head === null || typeof ResizeObserver === 'undefined') return () => undefined;
  observer ??= new ResizeObserver((entries) => {
    for (const entry of entries) fits.get(entry.target)?.();
  });
  if (!fontsWatched && typeof document !== 'undefined' && 'fonts' in document) {
    fontsWatched = true;
    // A face that arrives later changes every width without changing a box.
    document.fonts.addEventListener('loadingdone', () => {
      for (const measure of fits.values()) measure();
    });
  }
  const measure = (): void => fitMiddle(root);
  fits.set(head, measure);
  observer.observe(head);
  measure();
  return () => {
    fits.delete(head);
    observer?.unobserve(head);
  };
}
