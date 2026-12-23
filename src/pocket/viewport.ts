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
/** By then a keyboard is up, and the page has the size it keeps. */
const SETTLED_MS = 400;

const typesIn = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement &&
    !['button', 'checkbox', 'radio', 'file'].includes(element.type));

export interface Seen {
  /** What is seen of the page: `visualViewport`'s height and place, and how much it is magnified. */
  readonly height: number;
  readonly top: number;
  readonly scale: number;
  /** The window's own height. */
  readonly inner: number;
  /** The tallest it was at this width. */
  readonly tallest: number;
  /** A field has the caret. */
  readonly typing: boolean;
}

export interface Room {
  readonly height: number;
  readonly shift: number;
  readonly keys: boolean;
}

/** What the page takes of that. */
export function roomOf(seen: Seen): Room {
  // A page that is magnified is seen in part: its whole is what counts.
  const height = Math.round(seen.height * seen.scale);
  const keys = seen.typing && seen.tallest - height > KEYBOARD_PX;
  if (keys) return { height, shift: Math.max(0, Math.round(seen.top)), keys };
  // With no field there is no keyboard, whatever a phone that is slow to say so still answers.
  return { height: seen.typing ? height : Math.max(height, seen.inner), shift: 0, keys };
}

export function followViewport(): void {
  const root = document.documentElement;
  const seen = window.visualViewport;
  let tallest = 0;
  let wide = 0;
  let keys = false;
  const measure = (): void => {
    const inner = window.innerHeight;
    const now = {
      height: seen?.height ?? inner,
      top: seen?.offsetTop ?? 0,
      scale: seen?.scale ?? 1,
    };
    // Turned on its side: what was tallest before says nothing now.
    if (window.innerWidth !== wide) {
      wide = window.innerWidth;
      tallest = 0;
    }
    tallest = Math.max(tallest, Math.round(now.height * now.scale), inner);
    const typing = typesIn(document.activeElement);
    const room = roomOf({ ...now, inner, tallest, typing });
    root.style.setProperty('--pk-height', `${room.height}px`);
    root.style.setProperty('--pk-shift', `${room.shift}px`);
    root.toggleAttribute('data-keys', room.keys);
    if (room.keys && !keys) keepInSight();
    keys = room.keys;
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

/** A field in the middle of a list (an answer of one's own on the first screen) is over the keyboard. */
function keepInSight(): void {
  const field = document.activeElement;
  if (!typesIn(field) || field.closest('.pk-foot, .pk-sheet') !== null) return;
  const bring = (): void => {
    if (document.activeElement === field) field.scrollIntoView({ block: 'center' });
  };
  // At once, under the keyboard that rises: Safari leaves a smooth scroll half way when what it
  // scrolls changes meanwhile. Again when the phone has settled.
  requestAnimationFrame(bring);
  setTimeout(bring, SETTLED_MS);
}
