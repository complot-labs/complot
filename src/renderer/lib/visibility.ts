import type { WindowVisibility } from '../../shared/bridge';
import { bridge } from './bridge';
import { createStore, useStore } from './store';

/**
 * Whether the window is on screen. It is `hidden` while the window sits in the
 * tray or is minimized: features pause polling, animation and rendering then.
 * Mirrored on `<html data-window>` so CSS can react too.
 */
const visibility = createStore<WindowVisibility>('hidden');

export function initVisibility(): void {
  const apply = (next: WindowVisibility): void => {
    visibility.set(next);
    document.documentElement.dataset.window = next;
  };
  apply('hidden');
  bridge.window.onVisibility(apply);
}

export function useWindowVisibility(): WindowVisibility {
  return useStore(visibility);
}

/** Whether the window is on screen right now, outside React's drawing. */
export function windowVisibility(): WindowVisibility {
  return visibility.get();
}

export function onWindowVisibility(listener: (visibility: WindowVisibility) => void): () => void {
  return visibility.subscribe(() => listener(visibility.get()));
}
