/**
 * One IntersectionObserver for the whole window. Loops pause while their
 * element is off screen (scrolled away, or inside something not displayed).
 * An element may have several listeners (a loop and a mark, say).
 */
type Listener = (onScreen: boolean) => void;

const listeners = new WeakMap<Element, Set<Listener>>();
/** The last answer for each element, so a listener that joins late hears it at once. */
const seen = new WeakMap<Element, boolean>();
let observer: IntersectionObserver | undefined;

function shared(): IntersectionObserver {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      seen.set(entry.target, entry.isIntersecting);
      const set = listeners.get(entry.target);
      if (set === undefined) continue;
      for (const listener of [...set]) listener(entry.isIntersecting);
    }
  });
  return observer;
}

/** Calls `listener` whenever the element enters or leaves the screen. Returns the stop function. */
export function watchOnScreen(element: Element, listener: Listener): () => void {
  let set = listeners.get(element);
  if (set === undefined) {
    set = new Set();
    listeners.set(element, set);
    shared().observe(element);
  } else {
    const known = seen.get(element);
    if (known !== undefined) listener(known);
  }
  set.add(listener);
  const own = set;
  return () => {
    own.delete(listener);
    if (own.size > 0 || listeners.get(element) !== own) return;
    listeners.delete(element);
    seen.delete(element);
    shared().unobserve(element);
  };
}
