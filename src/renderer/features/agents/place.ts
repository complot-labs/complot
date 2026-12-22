/**
 * What stands in place of the room: the Schedule, or the list of what waits for the person. One
 * at a time, and choosing an agent or a room always leaves both, whoever asks for it (a row, a
 * shortcut, a notification).
 */
import { createStore, useStore } from '../../lib/store';

export type Screen = 'schedule' | 'needs';

export const placeStore = createStore<Screen | null>(null);

export function openScreen(screen: Screen): void {
  if (placeStore.get() !== screen) placeStore.set(screen);
}

export function leaveScreen(screen?: Screen): void {
  const now = placeStore.get();
  if (now !== null && (screen === undefined || now === screen)) placeStore.set(null);
}

export function useScreen(): Screen | null {
  return useStore(placeStore);
}
