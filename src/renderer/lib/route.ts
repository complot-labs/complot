import { useSyncExternalStore } from 'react';

/**
 * The hash route, e.g. `#/dev/gallery` → `/dev/gallery`. The app itself has
 * no URL routing; only development pages use it.
 */
function read(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
}

export function useRoute(): string {
  return useSyncExternalStore(subscribe, read);
}
