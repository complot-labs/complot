/**
 * The room the page has: the whole screen, less the keyboard while it is up.
 *
 * A phone puts its keyboard over the page, or makes the page shorter, or slides it up, by its
 * maker and its version. The page asks one thing of all of them, what is seen of it
 * (`visualViewport`), and takes that height and that place itself, so the message box always
 * stands on the keyboard and nothing is ever behind it.
 */

/** Less than this between the page and what is seen of it is a browser's bar, not a keyboard. */
const KEYBOARD_PX = 120;

const typesIn = (element: Element | null): boolean =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement &&
    !['button', 'checkbox', 'radio', 'file'].includes(element.type));

export function followViewport(): void {
  const root = document.documentElement;
  const seen = window.visualViewport;
  let tallest = 0;
  let wide = 0;
  const measure = (): void => {
    // A page that is magnified is seen in part: its whole is what counts.
    const height = Math.round((seen?.height ?? window.innerHeight) * (seen?.scale ?? 1));
    const width = window.innerWidth;
    // Turned on its side: what was tallest before says nothing now.
    if (width !== wide) {
      wide = width;
      tallest = 0;
    }
    tallest = Math.max(tallest, height, window.innerHeight);
    const keys = typesIn(document.activeElement) && tallest - height > KEYBOARD_PX;
    root.style.setProperty('--pk-height', `${height}px`);
    root.style.setProperty('--pk-shift', `${Math.round(seen?.offsetTop ?? 0)}px`);
    root.toggleAttribute('data-keys', keys);
  };
  measure();
  seen?.addEventListener('resize', measure);
  seen?.addEventListener('scroll', measure);
  window.addEventListener('resize', measure);
  document.addEventListener('focusin', measure);
  document.addEventListener('focusout', () => {
    // The page the phone slid up for the keyboard comes down with it.
    requestAnimationFrame(() => {
      if (!typesIn(document.activeElement)) window.scrollTo(0, 0);
      measure();
    });
  });
}
