/**
 * The window's bridge to the desktop shell, for a page with no shell: what a phone can answer is
 * answered from the page itself (whether it is on screen, the color of its bar), and the rest does
 * nothing. The build puts this module in the place of `renderer/lib/bridge.ts`.
 */
import type { Bridge } from '../shared/bridge';

const nothing = (): void => undefined;
const never = () => nothing;

const onScreen = (): 'visible' | 'hidden' =>
  document.visibilityState === 'hidden' ? 'hidden' : 'visible';

/** The bar of the phone's browser takes the color the page has under it. */
function paintBar(color: string): void {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta === null) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.append(meta);
  }
  if (meta.content !== color) meta.content = color;
}

export const bridge: Bridge = {
  host: { requestPort: nothing, onDown: never },
  window: {
    ready: nothing,
    setChrome: () => paintBar(getComputedStyle(document.documentElement).backgroundColor),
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
