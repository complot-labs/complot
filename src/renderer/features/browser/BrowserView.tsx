import { useEffect, useRef, useState } from 'react';
import type { Rect } from '../../../shared/browser';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { useWindowVisibility } from '../../lib/visibility';
import { Button } from '../../ui/Button';
import { browserViewStrings } from './strings';
import { useBrowserTab, useViewsCovered, views } from './views';

/** Chromium's code for a request the browser itself refused (blocked site or address). */
const BLOCKED = -20;
/** How long placement keeps following the box after something starts moving. */
const FOLLOW_MS = 450;

export interface BrowserViewProps {
  readonly tabId: string;
  /**
   * Something of the app's own covers this view now. Overlays that can sit
   * over any view call `coverBrowserViews()` instead.
   */
  readonly covered?: boolean;
  readonly className?: string;
}

/**
 * A browser tab's page, drawn by main exactly where this box is. The box
 * reports its place without flooding (only when it changes, at most once a
 * frame, following it while the app animates), swaps to a still image while
 * an overlay covers it, and shows the crashed and failed states itself.
 */
export function BrowserView({ tabId, covered = false, className = '' }: BrowserViewProps) {
  const s = useStrings(browserViewStrings);
  const box = useRef<HTMLDivElement>(null);
  const tab = useBrowserTab(tabId);
  const appCovered = useViewsCovered();
  const windowShown = useWindowVisibility() !== 'hidden';
  const [still, setStill] = useState<{ token: number; dataUrl: string } | null>(null);

  const failed =
    tab === null || tab?.crashed === true || (tab?.error != null && tab.loading === false);
  const live = tab != null && !failed && windowShown;
  const isCovered = covered || appCovered;

  useEffect(() => {
    return views.onStill(tabId, (message) => {
      if (message.dataUrl === null) setStill(null);
      else if (message.dataUrl !== '') setStill({ token: message.token, dataUrl: message.dataUrl });
    });
  }, [tabId]);

  useEffect(() => {
    const element = box.current;
    if (element === null || !live) {
      views.send({ type: 'place', tabId, rect: null, covered: false });
      setStill(null);
      return;
    }
    let last = '';
    let onScreen = true;
    let frame = 0;
    let until = 0;
    const send = (): void => {
      const r = element.getBoundingClientRect();
      const rect: Rect | null =
        onScreen && r.width >= 1 && r.height >= 1
          ? {
              x: Math.round(r.left),
              y: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
            }
          : null;
      const key = rect === null ? 'none' : `${rect.x},${rect.y},${rect.width},${rect.height}`;
      if (key === last) return;
      last = key;
      views.send({ type: 'place', tabId, rect, covered: isCovered });
    };
    const tick = (): void => {
      frame = 0;
      send();
      if (performance.now() < until) frame = requestAnimationFrame(tick);
    };
    const follow = (): void => {
      until = performance.now() + FOLLOW_MS;
      if (frame === 0) frame = requestAnimationFrame(tick);
    };
    const resize = new ResizeObserver(follow);
    resize.observe(element);
    const intersection = new IntersectionObserver((entries) => {
      onScreen = entries.some((entry) => entry.isIntersecting);
      send();
    });
    intersection.observe(element);
    const events = ['transitionrun', 'transitionend', 'animationstart', 'animationend', 'scroll'];
    for (const name of events) document.addEventListener(name, follow, true);
    window.addEventListener('resize', follow);
    // The first placement (and every change of cover) goes out at once.
    send();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      for (const name of events) document.removeEventListener(name, follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [tabId, live, isCovered]);

  // Off screen when this box goes away.
  useEffect(() => () => views.send({ type: 'place', tabId, rect: null, covered: false }), [tabId]);

  const reload = (): void => {
    void host.call('browser.go', { tabId, action: 'reload' }).catch(() => undefined);
  };

  let state: { text: string; action: string | null } | null = null;
  if (tab === null) state = { text: s.gone, action: null };
  else if (tab?.crashed === true) state = { text: s.crashed, action: s.reload };
  else if (tab?.error != null && !tab.loading) {
    state = {
      text: tab.error.code === BLOCKED ? s.blocked : s.loadFailed(hostOf(tab.error.url || tab.url)),
      action: s.tryAgain,
    };
  }

  return (
    <div
      ref={box}
      className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${className}`}
      data-browser-view={tabId}
    >
      {still !== null && isCovered && live ? (
        <img
          alt=""
          src={still.dataUrl}
          className="pointer-events-none absolute inset-0 size-full select-none object-fill"
          onLoad={() => views.send({ type: 'stillShown', tabId, token: still.token })}
        />
      ) : null}
      {state !== null ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-8 p-24 text-center">
          <p className="text-ui text-ink-2">{state.text}</p>
          {tab?.error != null && tab.error.code !== BLOCKED ? (
            // The only reason given: readable, not the ink of what cannot be used.
            <p className="font-code text-meta text-ink-3">{tab.error.description}</p>
          ) : null}
          {state.action !== null ? (
            <Button variant="outline" size={28} onClick={reload}>
              {state.action}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
