import { bridge } from '../../lib/bridge';
import { createStore, useStore } from '../../lib/store';
import { isModalOpen } from '../../ui/modal-state';

/**
 * The app in full screen, like a film player's: the window covers the whole screen and the
 * taskbar, the system's window buttons are gone and nothing drags the window. Main owns the
 * state; the page asks for it (F11, the palette) and hears when it changed.
 */
const state = createStore(false);

// Outside the app's window (tests, dev pages) there is no bridge: nothing to follow.
const inWindow = typeof window !== 'undefined';
if (inWindow)
  bridge?.window?.onFullScreen((on) => {
    state.set(on);
    document.documentElement.toggleAttribute('data-fullscreen', on);
  });

export function isFullScreen(): boolean {
  return state.get();
}

export function useFullScreen(): boolean {
  return useStore(state);
}

export function toggleFullScreen(): void {
  bridge?.window?.setFullScreen(!state.get());
}

/** Esc leaves full screen when nothing else takes it: a terminal, a dialog, a menu or a list. */
if (inWindow)
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || !state.get()) return;
    if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('.xterm, [role="menu"], [role="listbox"], [role="dialog"]')) {
      return;
    }
    if (isModalOpen()) return;
    // Esc is a plain key: the page is now in keyboard mode and would ring whatever has the focus.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !focused.matches('input, textarea, [contenteditable]')) {
      focused.blur();
    }
    bridge?.window?.setFullScreen(false);
  });
