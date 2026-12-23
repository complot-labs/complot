import {
  type EffectCallback,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
} from 'react';
import type { Place } from '../../../shared/workspace';
import { onWindowVisibility, windowVisibility } from '../../lib/visibility';
import { currentPlace, onPlace } from './place';
import { SectionContext } from './section-context';

/*
 * They live apart from the section slots on purpose: the shell's public surface
 * must not import the registry of sections, because every section imports the
 * shell to register itself.
 */

/**
 * Whether a section is the one on screen, in a visible window, right now. Code has two views:
 * `code` is its Chat view (every thread lives there), `terminals` the other.
 */
export function sectionVisible(section: Place): boolean {
  return windowVisibility() === 'visible' && currentPlace() === section;
}

function followVisible(listener: () => void): () => void {
  const undo = [onPlace(listener), onWindowVisibility(listener)];
  return () => {
    for (const stop of undo) stop();
  };
}

/**
 * True while a section is the one on screen and the window is visible. A
 * hidden section stays mounted: use this to stop its timers, polling and
 * drawing until it is shown again.
 *
 * Whoever asks draws again at every change of section, in the frame that has the two crossing.
 * With `asked` false it does not matter right now: the answer stays `false` and nothing draws.
 * What only does something then, and draws nothing, is `useWhileVisible`'s.
 */
export function useSectionVisible(section: Place, asked = true): boolean {
  return useSyncExternalStore(
    followVisible,
    useCallback(() => asked && sectionVisible(section), [asked, section]),
  );
}

/** The same for what stands in several places: true while the one it is drawn in is on screen. */
export function usePlaceVisible(): boolean {
  return useSectionVisible(useContext(SectionContext) ?? 'code');
}

/**
 * Runs `effect` while a section is on screen in a visible window, and what it returns when the
 * section leaves (or `deps` change, or the component goes). Nothing is drawn again for it: a
 * whole room drawn at every change of section, to mark it read, was felt in the change itself.
 */
export function useWhileVisible(
  section: Place,
  effect: EffectCallback,
  deps: readonly unknown[],
): void {
  const latest = useRef(effect);
  latest.current = effect;
  useEffect(() => {
    let undo: ReturnType<EffectCallback>;
    let on = false;
    const apply = (next: boolean): void => {
      if (next === on) return;
      on = next;
      if (on) {
        undo = latest.current();
        return;
      }
      if (typeof undo === 'function') undo();
      undo = undefined;
    };
    const read = (): void => apply(sectionVisible(section));
    read();
    const stop = followVisible(read);
    return () => {
      stop();
      apply(false);
    };
  }, [section, ...deps]);
}
