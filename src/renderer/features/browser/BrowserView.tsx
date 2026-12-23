import { useContext, useEffect, useRef, useState } from 'react';
import type { Rect } from '../../../shared/browser';
import { host } from '../../lib/host';
import { useStrings } from '../../lib/i18n';
import { useWindowVisibility } from '../../lib/visibility';
import { Button } from '../../ui/Button';
import { failureOf, failureWords } from './failure';
import { browserViewStrings } from './strings';
import {
  keepStill,
  lastStill,
  onPagesMoved,
  useBrowserTab,
  useViewsCovered,
  views,
  WindowKeys,
} from './views';

/** How long placement keeps following the box after something starts moving. */
const FOLLOW_MS = 450;
/** The token of a picture shown without a cover to answer for. */
const NO_COVER = -1;

export interface BrowserViewProps {
  readonly tabId: string;
  /**
   * Something of the app's own covers this view now. Overlays that can sit
   * over any view call `coverBrowserViews()` instead.
   */
  readonly covered?: boolean;
  /** The address stands right above the view (an address field): a failure does not write it again. */
  readonly addressShown?: boolean;
  /**
   * Shown to be watched: the person's pointer and keys do not reach the page
   * (an agent drives it). The page is the same real page, as sharp.
   */
  readonly readOnly?: boolean;
  /**
   * The box is being resized by hand (a divider dragged beside it): the page
   * keeps the size it had and is drawn as its still image, cut to the box,
   * until the drag ends. It is resized once, at the end, never on every move.
   */
  readonly frozen?: boolean;
  /**
   * The box is on its way to another place (its tab moves among the terminals): the page is drawn
   * as its still image, which moves and is cut with the box, and until that is painted the page
   * itself follows it at the size it had. It takes its new size once, when it has arrived. A page
   * that comes on screen on the way is only its last picture until then.
   */
  readonly moving?: boolean;
  /**
   * An agent's page: taken off screen it goes back to the size the agent
   * works at, not the size this box gave it. A person's own page keeps its
   * size, so it is as they left it when they come back.
   */
  readonly agentSize?: boolean;
  /**
   * The height at the box's foot that something of the app floats over (the
   * large view's exchange): the page is not drawn there, and keeps the box's
   * whole size, so nothing in it moves or reflows.
   */
  readonly foot?: number;
  /** The page's corners are rounded by this much (a phone's screen). */
  readonly radius?: number;
  readonly className?: string;
}

/**
 * A browser tab's page, drawn by main exactly where this box is. The box
 * reports its place without flooding (only when it changes, at most once a
 * frame, following it while the app animates), swaps to a still image while
 * an overlay covers it, and shows the crashed and failed states itself.
 */
export function BrowserView({
  tabId,
  covered = false,
  addressShown = false,
  readOnly = false,
  frozen = false,
  moving = false,
  agentSize = false,
  foot = 0,
  radius = 0,
  className = '',
}: BrowserViewProps) {
  const s = useStrings(browserViewStrings);
  const box = useRef<HTMLDivElement>(null);
  const tab = useBrowserTab(tabId);
  const appCovered = useViewsCovered();
  const keys = useContext(WindowKeys).join(' ');
  const windowShown = useWindowVisibility() !== 'hidden';
  const [still, setStill] = useState<{ token: number; dataUrl: string } | null>(null);

  const failed =
    tab === null || tab?.crashed === true || (tab?.error != null && tab.loading === false);
  const live = tab != null && !failed && windowShown;
  const isCovered = covered || appCovered || frozen || moving;
  /** The size the page was last given, kept while its box moves. */
  const given = useRef<{ readonly width: number; readonly height: number } | null>(null);

  useEffect(() => {
    return views.onStill(tabId, (message) => {
      if (message.dataUrl === null) setStill(null);
      else if (message.dataUrl !== '') {
        setStill({ token: message.token, dataUrl: message.dataUrl });
        keepStill(tabId, message.dataUrl);
      }
    });
  }, [tabId]);

  useEffect(() => {
    const element = box.current;
    const rest = agentSize ? { rest: true } : {};
    if (element === null || !live) {
      views.send({ type: 'place', tabId, rect: null, covered: false, ...rest });
      setStill(null);
      return;
    }
    if (moving && given.current === null) {
      const dataUrl = lastStill(tabId);
      if (dataUrl !== null) setStill({ token: NO_COVER, dataUrl });
      return;
    }
    let last = '';
    let onScreen = true;
    let frame = 0;
    let until = 0;
    const send = (): void => {
      const r = element.getBoundingClientRect();
      const size = (moving ? given.current : null) ?? {
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
      const rect: Rect | null =
        onScreen && r.width >= 1 && r.height >= 1
          ? { x: Math.round(r.left), y: Math.round(r.top), ...size }
          : null;
      if (rect !== null) given.current = size;
      const key =
        rect === null
          ? 'none'
          : `${rect.x},${rect.y},${rect.width},${rect.height},${foot},${radius}`;
      if (key === last) return;
      // Frozen, the page stays where it was placed when the drag began: no reflow per move.
      if (frozen && last !== '') return;
      last = key;
      views.send({
        type: 'place',
        tabId,
        rect,
        covered: isCovered,
        ...(readOnly ? { readOnly: true } : {}),
        ...(rect === null ? rest : foot > 0 ? { foot } : {}),
        ...(rect !== null && radius > 0 ? { radius } : {}),
        ...(rect !== null && keys !== '' ? { keys: keys.split(' ') } : {}),
      });
    };
    const tick = (): void => {
      frame = 0;
      send();
      // What moves the box may say nothing of it (a scripted animation): followed to its end.
      if (moving || performance.now() < until) frame = requestAnimationFrame(tick);
    };
    const follow = (): void => {
      until = performance.now() + FOLLOW_MS;
      if (frame === 0) frame = requestAnimationFrame(tick);
    };
    // A scroll moves the box only when it scrolls what holds it: a conversation beside it that
    // follows its own end kept the page measured on every frame while an agent worked.
    const moved = (event: Event): void => {
      const target = event.target;
      if (event.type === 'scroll' && target instanceof Node && !target.contains(element)) return;
      follow();
    };
    const resize = new ResizeObserver(follow);
    resize.observe(element);
    const intersection = new IntersectionObserver((entries) => {
      onScreen = entries.some((entry) => entry.isIntersecting);
      send();
    });
    intersection.observe(element);
    const events = ['transitionrun', 'transitionend', 'animationstart', 'animationend', 'scroll'];
    for (const name of events) document.addEventListener(name, moved, true);
    window.addEventListener('resize', follow);
    const offMoved = onPagesMoved(follow);
    // The first placement (and every change of cover) goes out at once.
    send();
    if (moving) follow();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      intersection.disconnect();
      for (const name of events) document.removeEventListener(name, moved, true);
      window.removeEventListener('resize', follow);
      offMoved();
    };
  }, [tabId, live, isCovered, readOnly, frozen, moving, agentSize, foot, radius, keys]);

  // Off screen when this box goes away.
  useEffect(
    () => () =>
      views.send({
        type: 'place',
        tabId,
        rect: null,
        covered: false,
        ...(agentSize ? { rest: true } : {}),
      }),
    [tabId, agentSize],
  );

  const reload = (): void => {
    void host.call('browser.go', { tabId, action: 'reload' }).catch(() => undefined);
  };

  let state: { text: string; why: string | null; action: string | null } | null = null;
  if (tab === null) state = { text: s.gone, why: null, action: null };
  else if (tab?.crashed === true) state = { text: s.crashed, why: null, action: s.reload };
  else if (tab?.error != null && !tab.loading) {
    const failure = failureOf(tab.error);
    const action = failure.retry ? s.tryAgain : null;
    if (failure.kind === 'blocked') state = { text: s.blocked, why: null, action };
    else {
      state = {
        text: addressShown ? s.pageFailed : s.loadFailed(hostOf(tab.error.url || tab.url)),
        why: failureWords(failure.kind, s),
        action,
      };
    }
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
          className={`pointer-events-none absolute inset-0 size-full select-none ${
            // The box changes under the still: cut from the top left, never stretched. A phone's
            // screen keeps its shape at any size, and is seen whole.
            (frozen || moving) && radius === 0 ? 'object-cover object-left-top' : 'object-fill'
          }`}
          // What floats at the foot is over the page's picture as it is over the page: the foot is
          // not drawn under it either.
          style={foot > 0 ? { clipPath: `inset(0 0 ${foot}px 0)` } : undefined}
          onLoad={() => views.send({ type: 'stillShown', tabId, token: still.token })}
        />
      ) : null}
      {state !== null ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-8 p-24 text-center">
          <p className="text-ui text-ink-2">{state.text}</p>
          {state.why !== null ? (
            // The reason is read to act on it: an explanation's ink, never metadata's.
            <p className="text-meta text-ink-2">{state.why}</p>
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
