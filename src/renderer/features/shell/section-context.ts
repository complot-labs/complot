import { createContext, useContext } from 'react';
import type { Place } from '../../../shared/workspace';
import { getSetting, useSetting } from '../../lib/settings';
import { type PanelKeys, panelKeys } from './panel-keys';
import { placeOnScreen } from './state';

/** The section (or view of Code) a component is drawn in; `null` outside the shell (a development page). */
export const SectionContext = createContext<Place | null>(null);

/** Where the side panel of the section this component is drawn in keeps its state. */
export function usePanelKeys(): PanelKeys {
  return panelKeys(useContext(SectionContext));
}

/** Whether the side panel of the section this component is drawn in is open. */
export function usePanelOpen(): boolean {
  return useSetting(usePanelKeys().open);
}

/** Whether the side panel of the section on screen is open. */
export function isPanelOpen(): boolean {
  return getSetting(panelKeys(placeOnScreen()).open);
}
