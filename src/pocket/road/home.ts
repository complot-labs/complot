/**
 * The page as an app of the phone: whether it was opened from the Home Screen, how it gets there on
 * this phone, and what is kept here of the computer.
 */
import { createStore, useStore } from '../../renderer/lib/store';

/** What Android's browser hands over when the page can be added: its own question, for later. */
interface InstallEvent extends Event {
  prompt(): Promise<unknown>;
}

const agent = navigator.userAgent;
/** An iPad says it is a Mac: only one of them has a screen for fingers. */
export const isApple =
  /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
/** Only Safari may add to the Home Screen there; the others say which they are. */
export const isSafari = isApple && !/CriOS|FxiOS|EdgiOS|OPT\//.test(agent);

/**
 * Opened from an iPhone's Home Screen. The icon has its own cookies: the camera opens a code in
 * Safari, and what is let in there leaves the icon outside.
 */
export const isIcon = (navigator as { standalone?: boolean }).standalone === true;

export const atHome = isIcon || window.matchMedia('(display-mode: standalone)').matches;

const install = createStore<InstallEvent | null>(null);
export const useInstall = (): InstallEvent | null => useStore(install);

export function followInstall(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    install.set(event as InstallEvent);
  });
  window.addEventListener('appinstalled', () => install.set(null));
}

/** Shows the phone's own question. It can be shown once. */
export function askInstall(): void {
  const event = install.get();
  install.set(null);
  void event?.prompt().catch(() => undefined);
}

const WORKER = '/worker.js';

/**
 * The page's worker keeps the page itself, so it opens and says so when the computer is away. It
 * is asked for again at every start: a new version of the app is the one the next opening shows.
 */
export function keepPage(): void {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker
    .register(WORKER, { scope: '/', updateViaCache: 'none' })
    .catch(() => undefined);
}

/** Nothing of the computer stays on a phone it no longer knows: not a draft, not the page. */
export async function letGoOfAll(): Promise<void> {
  try {
    sessionStorage.clear();
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith('complot.')) localStorage.removeItem(key);
    }
  } catch {
    // It kept nothing then.
  }
  if (!('caches' in window)) return;
  const names = await caches.keys().catch((): string[] => []);
  await Promise.all(names.map((name) => caches.delete(name)));
}
