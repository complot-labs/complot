import { type RefObject, useEffect } from 'react';

/**
 * One IntersectionObserver for the whole family. Loops pause while their
 * element is off screen (scrolled away, or inside something not displayed).
 */
type Listener = (onScreen: boolean) => void;

const listeners = new WeakMap<Element, Listener>();
let observer: IntersectionObserver | undefined;

function shared(): IntersectionObserver {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
  });
  return observer;
}

/** Calls `listener` whenever the element enters or leaves the screen. Returns the stop function. */
export function watchOnScreen(element: Element, listener: Listener): () => void {
  listeners.set(element, listener);
  shared().observe(element);
  return () => {
    listeners.delete(element);
    shared().unobserve(element);
  };
}

/**
 * Marks the element with `data-offscreen` while it is not on screen, without
 * re-rendering. The family's CSS pauses its loops on that attribute.
 */
export function useOffscreenMark(ref: RefObject<Element | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (element === null) return;
    return watchOnScreen(element, (onScreen) => {
      element.toggleAttribute('data-offscreen', !onScreen);
    });
  }, [ref]);
}
