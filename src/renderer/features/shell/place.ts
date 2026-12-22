import { useSyncExternalStore } from 'react';
import type { Place, Section } from '../../../shared/workspace';
import { getSetting, onSetting } from '../../lib/settings';

/*
 * What the window shows: a section, or the Terminals view of Code. It imports no interface code
 * and nothing of the shell, so everything may ask it.
 */

/** What a section shows now: Code, the view it was left on. */
export function placeOf(section: Section): Place {
  return section === 'code' && getSetting('code.view') === 'terminals' ? 'terminals' : section;
}

/** What the window shows now. */
export function currentPlace(): Place {
  return placeOf(getSetting('workspace.section'));
}

/** Calls `listener` when what the window shows changes. Returns the undo. */
export function onPlace(listener: () => void): () => void {
  let last = currentPlace();
  const read = (): void => {
    const next = currentPlace();
    if (next === last) return;
    last = next;
    listener();
  };
  const undo = [onSetting('workspace.section', read), onSetting('code.view', read)];
  return () => {
    for (const stop of undo) stop();
  };
}

export function usePlace(): Place {
  return useSyncExternalStore(onPlace, currentPlace);
}
