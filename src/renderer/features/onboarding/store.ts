/**
 * Whether the welcome screen is open. It opens by itself on the first run
 * (`onboarding.done` is false in the host's own settings) and from Settings ›
 * About; finishing or skipping it marks it done.
 */
import { host } from '../../lib/host';
import { setSetting } from '../../lib/settings';
import { createStore, useStore } from '../../lib/store';

const open = createStore(false);

export function useWelcomeOpen(): boolean {
  return useStore(open);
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
 * Opens it once when the host's settings say it was never done. Asked of the
 * host itself, so defaults used while the host was slow never open it.
 */
export function welcomeOnFirstRun(): () => void {
  if (checked) return () => undefined;
  const ask = (): void => {
    if (checked) return;
    checked = true;
    host
      .call('settings.getAll')
      .then((settings) => {
        if (settings['onboarding.done'] === false) open.set(true);
      })
      .catch(() => {
        checked = false;
      });
  };
  if (host.status === 'connected') {
    ask();
    return () => undefined;
  }
  return host.onStatus((status) => {
    if (status === 'connected') ask();
  });
}
