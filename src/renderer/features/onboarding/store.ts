/**
 * Whether the welcome screen is open. It opens by itself on the first run
 * (`onboarding.done` is false in the host's own settings) and from Settings ›
 * About; finishing or skipping it marks it done.
 */
import { hostSettings, setSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';

const open = createStore(false);
/** The host has said whether this is the first run. */
const decided = createStore(false);

export function useWelcomeOpen(): boolean {
  return useStore(open);
}

export function useWelcomeDecided(): boolean {
  return useStore(decided);
}

/** From Settings › About. */
export function openWelcome(): void {
  open.set(true);
}

export function closeWelcome(): void {
  open.set(false);
  setSetting('onboarding.done', true).catch(() => undefined);
}

let checked = false;

/**
 * Opens it once when the host's settings say it was never done. Read from the
 * host's own first answer, so defaults used while the host was slow never open it.
 */
export function welcomeOnFirstRun(): () => void {
  if (checked) return () => undefined;
  checked = true;
  void hostSettings().then((settings) => {
    if (settings['onboarding.done'] === false) open.set(true);
    decided.set(true);
  });
  return () => undefined;
}
