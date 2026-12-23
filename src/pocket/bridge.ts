/**
 * The window's bridge to the desktop shell, for a page with no shell: what a phone can answer is
 * answered from the page itself (whether it is on screen), and the rest does
 * nothing. The build puts this module in the place of `renderer/lib/bridge.ts`.
 */
import type { Bridge } from '../shared/bridge';

const nothing = (): void => undefined;
const never = () => nothing;

const onScreen = (): 'visible' | 'hidden' =>
  document.visibilityState === 'hidden' ? 'hidden' : 'visible';

export const bridge: Bridge = {
  host: { requestPort: nothing, onDown: never },
  window: {
    ready: nothing,
    // The phone's own line of time and battery takes the page's color from `index.html`.
    setChrome: nothing,
    onVisibility: (listener) => {
      const tell = (): void => listener(onScreen());
      tell();
      document.addEventListener('visibilitychange', tell);
      window.addEventListener('pageshow', tell);
      return () => {
        document.removeEventListener('visibilitychange', tell);
        window.removeEventListener('pageshow', tell);
      };
    },
    setFullScreen: nothing,
    onFullScreen: never,
    onAsk: never,
    answer: nothing,
  },
  // Nothing of a phone is written down on the computer: a failure is said where it happens.
  log: {
    reportError: (report) => {
      if (import.meta.env.COMPLOT_DEV_PAGES) console.error(report.message, report.stack ?? '');
    },
  },
  storage: { onFault: never, act: nothing },
  browser: { requestPort: nothing },
  voice: {
    requestPort: nothing,
    onDown: never,
    reset: nothing,
    onToggle: never,
    queryShortcut: nothing,
    onShortcut: never,
    open: nothing,
  },
  files: { pathOf: () => null, pickFolder: () => Promise.resolve(null) },
  backdrop: {
    keep: () => Promise.resolve(null),
    read: () => Promise.resolve(null),
    remove: () => Promise.resolve(),
  },
};
