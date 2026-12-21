import { type ComponentType, createElement, lazy, useState } from 'react';
import { type FetchedOnce, fetchOnce } from './fetch-once';

/**
 * The parts of the app that are fetched apart from its start (a screen, a tab
 * of the side panel, a dialog's pages), and fetched ahead: once the window has
 * shown its first picture, every one is read in turn while it rests, so the
 * first opening of any of them draws in the same pass as whatever opened it.
 */

const ahead: (() => Promise<unknown>)[] = [];
let reading: Promise<void> | null = null;

/** Declares a part to fetch ahead. A part declared after the reading began is read at once. */
export function fetchAhead(load: () => Promise<unknown>): void {
  ahead.push(load);
  if (reading !== null) void load().catch(() => undefined);
}

/** A window that never rests still has every part at hand soon after. */
const REST_WITHIN_MS = 1000;

/** Resolves when the window has nothing else to do, or after a moment. */
function rest(): Promise<void> {
  return new Promise((done) => {
    window.requestIdleCallback(() => done(), { timeout: REST_WITHIN_MS });
  });
}

/**
 * Fetches every declared part, one at each rest of the window, so its own work (the host's
 * answers, a frame) is never queued behind them. Safe to call more than once.
 */
export function fetchAllAhead(): Promise<void> {
  reading ??= (async () => {
    for (const load of [...ahead]) {
      // A part that fails here is tried again by its first opening.
      await load().catch(() => undefined);
      await rest();
    }
  })();
  return reading;
}

/**
 * A component fetched apart and ahead. Drawn once it is here, it is on screen in the same
 * pass as its parent; opened before, it waits under the nearest Suspense boundary, as a
 * lazy component does. Each place keeps what it chose at its first drawing, so a part that
 * arrives meanwhile does not draw that place a second time.
 */
export function lazyPart<P extends object>(
  importer: () => Promise<{ readonly default: ComponentType<P> }>,
): ComponentType<P> & { readonly part: FetchedOnce<ComponentType<P>> } {
  const part = fetchOnce(importer);
  const Awaited = lazy(part.load);
  fetchAhead(part.load);
  // biome-ignore lint/correctness/noComponentHookFactories: made once per part, where its module loads
  function Part(props: P) {
    const [Drawn] = useState<ComponentType<P>>(() => part.ready() ?? (Awaited as ComponentType<P>));
    return createElement(Drawn, props);
  }
  return Object.assign(Part, { part });
}
