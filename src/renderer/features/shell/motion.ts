import { useLayoutEffect, useRef, useState } from 'react';

/** A duration token as milliseconds, as it resolves right now (keyboard input and reduced motion make it 0). */
export function tokenMs(name: string): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return 0;
  return raw.endsWith('ms') ? value : value * 1000;
}

/** A length token in pixels. */
export function tokenPx(name: string): number {
  const value = Number.parseFloat(tokenText(name));
  return Number.isFinite(value) ? value : 0;
}

export function tokenText(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Nothing animates in a window nobody sees: its clock does not run, so an animation would never end. */
export function windowShown(): boolean {
  return document.documentElement.dataset.window !== 'hidden';
}

export type Presence = 'closed' | 'opening' | 'open' | 'closing';

/**
 * Follows `open` through a slide. While `opening` or `closing`, `run` starts
 * the animations (Web Animations, so nothing is left in the styles) and the
 * phase settles when they end. No animations — the keyboard asked, reduced
 * motion, a hidden window — settles at once. A change of `mode` (the layout
 * the pane lives in) also settles at once.
 */
export function usePresence(
  open: boolean,
  mode: unknown,
  run: (opening: boolean) => readonly Animation[],
): Presence {
  const [phase, setPhase] = useState<Presence>(open ? 'open' : 'closed');
  const [seenMode, setSeenMode] = useState(mode);
  const runner = useRef(run);
  runner.current = run;

  const target = phase === 'open' || phase === 'opening';
  let current = phase;
  if (seenMode !== mode) {
    setSeenMode(mode);
    current = open ? 'open' : 'closed';
    setPhase(current);
  } else if (open !== target) {
    current = open ? 'opening' : 'closing';
    setPhase(current);
  }

  useLayoutEffect(() => {
    if (phase !== 'opening' && phase !== 'closing') return;
    const settled: Presence = phase === 'opening' ? 'open' : 'closed';
    const animations = runner.current(phase === 'opening');
    if (animations.length === 0) {
      setPhase(settled);
      return;
    }
    let live = true;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (live) setPhase(settled);
    });
    return () => {
      live = false;
      for (const animation of animations) animation.cancel();
    };
  }, [phase]);

  return current;
}

/** Slides an element along x between two offsets (CSS lengths or percentages of itself). */
export function slideX(element: Element, from: string, to: string, duration: number): Animation {
  return element.animate([{ translate: `${from} 0` }, { translate: `${to} 0` }], {
    duration,
    easing: tokenText('--ease-move'),
  });
}

/** Reveals or covers the left part of an element without touching its layout. */
export function clipLeft(element: Element, from: number, to: number, duration: number): Animation {
  const radius = getComputedStyle(element).borderTopLeftRadius;
  const frame = (inset: number): Keyframe => ({
    clipPath: `inset(0 0 0 ${inset}px round ${radius})`,
  });
  return element.animate([frame(from), frame(to)], {
    duration,
    easing: tokenText('--ease-move'),
  });
}
