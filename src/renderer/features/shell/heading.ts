import { useLayoutEffect } from 'react';
import type { Section } from '../../../shared/workspace';
import { createStore, useStore } from '../../lib/store';

/**
 * A name is written once per screen. The header of what is open owns it: that
 * is where it is read and renamed. While such a header is on screen it says so
 * here, and the section's breadcrumb leaves the name out and says only where
 * the thing lives (its project). With no header on screen the breadcrumb says
 * the whole path again.
 *
 * It lives apart from the section slots for the same reason `useSectionVisible`
 * does: every section imports the shell to register itself.
 */
const headers = createStore<Readonly<Partial<Record<Section, number>>>>({});

/** For a header that shows the name of what is open, for as long as it is on screen. */
export function useHeaderNames(section: Section, shown = true): void {
  // Before paint: the breadcrumb never shows the name for a frame next to the header that has it.
  useLayoutEffect(() => {
    if (!shown) return;
    const claim = (by: number): void => {
      headers.set((before) => ({ ...before, [section]: (before[section] ?? 0) + by }));
    };
    claim(1);
    return () => claim(-1);
  }, [section, shown]);
}

/** For a section's breadcrumb: a header on screen already says the last part of the path. */
export function useNamedByHeader(section: Section): boolean {
  return (useStore(headers)[section] ?? 0) > 0;
}
