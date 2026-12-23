import { type ReactNode, type Ref, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  bezelAt,
  type DeviceSpec,
  frameOf,
  type PhoneModel,
  phoneById,
} from '../../../../shared/device';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { BrowserView } from '../../browser/BrowserView';
import { useBrowserTab } from '../../browser/views';
import { SidePointer } from '../browser/Looking';
import { useCoverWhenOverlapped } from '../browser/useCoverWhenOverlapped';
import { deviceStrings } from './strings';

interface Told {
  readonly spec: DeviceSpec;
  /** The engine could tell the page its safe areas. */
  readonly insets: boolean;
}

/**
 * What each page was last told, while it lives: a phone that comes back on screen (its tab shown
 * again, or moved among the terminals) is lit from its first frame.
 */
const toldPages = new Map<string, Told>();

/** The phone, its turn and its appearance: what the page lays out for, apart from its size. */
const shapeOf = (spec: DeviceSpec): string =>
  `${spec.model}|${spec.orientation}|${spec.appearance}`;
const specKey = (spec: DeviceSpec): string => `${shapeOf(spec)}|${spec.scale}`;

/** The page shows the server's web build (any path of it). */
function onApp(pageUrl: string, url: string): boolean {
  return url !== '' && pageUrl.startsWith(url.replace(/\/$/, ''));
}

/**
 * The phone: the black body, the glass and, on it, the page of the device's own
 * browser, told which phone it is on before it loads anything. Shrunk to the
 * scale the room gives, true size when there is room.
 *
 * The page comes on the glass once, when it was told the phone as it is drawn
 * and has loaded the app: until then the glass stays unlit, in its place, so
 * the first thing seen is the settled one. While the room changes size the
 * glass shows the page's picture, at the size of the moment, and the page is
 * told once, at the end. A note under the phone has a line of its own, there
 * with or without words, so it never moves the phone.
 */
export function Phone({
  pageId,
  threadId,
  url,
  model,
  orientation,
  appearance,
  scale,
  steady,
  moving,
  onDrawn,
}: {
  readonly pageId: string;
  readonly threadId: string;
  readonly url: string;
  readonly model: PhoneModel;
  readonly orientation: DeviceSpec['orientation'];
  readonly appearance: DeviceSpec['appearance'];
  readonly scale: number;
  readonly steady: boolean;
  /** Its tab is on its way to another place, or has just arrived. */
  readonly moving: boolean;
  /**
   * Where the place takes the phone's shape: told which phone is drawn, and how it is held, once
   * its page has been told. What there is to say is then said on the unlit glass, with no line of
   * its own under it.
   */
  readonly onDrawn?: (model: string, orientation: DeviceSpec['orientation']) => void;
}) {
  const s = useStrings(deviceStrings);
  const box = useRef<HTMLDivElement>(null);
  const page = useBrowserTab(pageId);
  const pageUrl = page?.url ?? null;
  const wanted: DeviceSpec = { model: model.id, orientation, appearance, scale };
  const wantedKey = specKey(wanted);
  const [told, setTold] = useState<Told | null>(() =>
    page != null && !page.asleep && !page.crashed && !page.loading && onApp(page.url, url)
      ? (toldPages.get(pageId) ?? null)
      : null,
  );
  // The page comes on the glass once, when it has the app (or says why it has not) and was told
  // the phone as it is drawn now; from then on it stays, through its own loads.
  const [lit, setLit] = useState(told !== null);
  const toldKey = told === null ? null : specKey(told.spec);
  const first = told === null;
  // A page that did not take what it was told is told again, twice at most.
  const [attempt, setAttempt] = useState(0);
  const latest = useRef(wanted);
  latest.current = wanted;
  // One word to the page at a time; what changed meanwhile goes when it answered.
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A page lit from memory is told again once, in case the engine let go of it meanwhile.
  const again = useRef(told !== null);
  // Its size goes to the page when the room keeps its own; another phone, a turn, at once.
  const shape = shapeOf(wanted);
  const resized = first || (told !== null && shapeOf(told.spec) === shape);
  const waits = moving || (resized && !steady);
  useEffect(() => {
    if (waits || busy.current || (wantedKey === toldKey && !again.current)) return;
    const spec = latest.current;
    again.current = false;
    busy.current = true;
    host
      .call('device.show', { tabId: pageId, spec })
      .then((result) => {
        busy.current = false;
        const next = { spec, insets: result.insets };
        toldPages.set(pageId, next);
        if (mounted.current) setTold(next);
      })
      .catch((error: unknown) => {
        busy.current = false;
        reportError('error', error);
        if (attempt >= 2) return;
        window.setTimeout(() => {
          if (mounted.current) setAttempt((n) => n + 1);
        }, 1500);
      });
  }, [pageId, wantedKey, toldKey, attempt, waits]);

  // Once told, the page loads the server's web build (again only when it shows another address).
  useEffect(() => {
    if (first || pageUrl === null || url === '' || onApp(pageUrl, url)) return;
    void host.call('browser.navigate', { tabId: pageId, url }).catch((error: unknown) => {
      reportError('error', error);
    });
  }, [first, pageUrl, url, pageId]);

  const loaded =
    page != null &&
    !page.loading &&
    (page.crashed || page.error !== null || (pageUrl !== null && onApp(pageUrl, url)));
  useEffect(() => {
    if (!lit && loaded && toldKey !== null && toldKey === wantedKey) setLit(true);
  }, [lit, loaded, toldKey, wantedKey]);

  // The phone follows the room as it changes size. Another phone or a turn is drawn when the page
  // has it: until then the glass keeps the phone the page lays out for.
  const kept = lit && told !== null && shapeOf(told.spec) !== shape;
  const drawn = kept ? told.spec : wanted;
  const catching = !kept && told !== null && told.spec.scale !== scale;
  const overlapped = useCoverWhenOverlapped(box, lit);
  const covered = overlapped || catching;

  const said = useRef(onDrawn);
  said.current = onDrawn;
  useLayoutEffect(
    () => said.current?.(drawn.model, drawn.orientation),
    [drawn.model, drawn.orientation],
  );

  // Building: only while the glass waits for the app's first load.
  const note =
    !lit && told !== null && page?.loading === true
      ? s.building
      : told !== null && !told.insets
        ? s.noInsets
        : '';
  return (
    <>
      <PhoneBody ref={box} spec={drawn}>
        {(radius) => (
          <>
            {lit && (
              <BrowserView tabId={pageId} covered={covered} moving={moving} radius={radius} />
            )}
            {lit && (
              <SidePointer
                tabId={pageId}
                threadId={threadId}
                agent={page?.agent ?? null}
                covered={covered || moving}
              />
            )}
            {onDrawn !== undefined && note !== '' && !lit && <p className="dv-on-glass">{note}</p>}
          </>
        )}
      </PhoneBody>
      {onDrawn === undefined && <p className="dv-said">{note}</p>}
    </>
  );
}

/** The phone itself: the black body, its corners the screen's plus the border, and the glass. */
export function PhoneBody({
  spec,
  ref,
  children,
}: {
  readonly spec: Pick<DeviceSpec, 'model' | 'orientation' | 'scale'>;
  readonly ref?: Ref<HTMLDivElement>;
  /** What is on the glass, for the radius of its corners. */
  readonly children?: (radius: number) => ReactNode;
}) {
  const body = phoneById(spec.model);
  const frame = frameOf(body, spec.orientation);
  const bezel = bezelAt(body, spec.scale);
  const radius = frame.radius * spec.scale;
  return (
    <div ref={ref} className="dv-room">
      <div className="dv-phone" style={{ padding: bezel, borderRadius: radius + bezel }}>
        <div
          className="dv-screen"
          style={{
            // Whole pixels, never one more than the page draws: its edge would show under it.
            width: Math.floor(frame.width * spec.scale),
            height: Math.floor(frame.height * spec.scale),
            borderRadius: radius,
          }}
        >
          {children?.(Math.round(radius))}
        </div>
      </div>
    </div>
  );
}
