import {
  Fragment,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  bezelAt,
  type DeviceSpec,
  frameOf,
  PHONES,
  type PhoneModel,
  phoneById,
} from '../../../../shared/device';
import { reportError } from '../../../lib/errors';
import { host } from '../../../lib/host';
import { useStrings } from '../../../lib/i18n';
import { Button } from '../../../ui/Button';
import { ChevronControl } from '../../../ui/ChevronControl';
import { Menu, MenuItem, MenuRadioGroup, MenuRadioItem, MenuSeparator } from '../../../ui/Menu';
import { BrowserView } from '../../browser/BrowserView';
import { useBrowserTab } from '../../browser/views';
import { SidePointer } from '../browser/Looking';
import { useCoverWhenOverlapped } from '../browser/useCoverWhenOverlapped';
import { useMoving } from '../parts/moving';
import { type Room, standOf } from './stand';
import { deviceStrings } from './strings';

/** How long the room keeps its size before a page is told it (an opening panel, a dragged edge). */
const SETTLE_MS = 160;

export interface PhoneAt {
  readonly model: PhoneModel;
  /** The page of the device's own browser on it; null until it is open. */
  readonly pageId: string | null;
}

export interface PhonesProps {
  readonly phones: readonly PhoneAt[];
  /** The thread whose agent's pointer is shown over the pages. */
  readonly threadId: string;
  readonly url: string;
  readonly orientation: DeviceSpec['orientation'];
  readonly appearance: DeviceSpec['appearance'];
  readonly onModel: (at: number, id: string) => void;
  /** Takes one of the two away. */
  readonly onRemove: (at: number) => void;
  /** The phone at this place is on screen: it needs its page. */
  readonly onSeen: (at: number) => void;
}

/** One phone, or two: each under its own name, both whole in the room there is (`stand.ts`). */
export function Phones({
  phones,
  threadId,
  url,
  orientation,
  appearance,
  onModel,
  onRemove,
  onSeen,
}: PhonesProps) {
  const s = useStrings(deviceStrings);
  const area = useRef<HTMLDivElement>(null);
  const moving = useArriving(useMoving());
  const { room, steady } = useRoom(area, moving);
  const [chosen, setChosen] = useState(0);
  const front = Math.min(chosen, phones.length - 1);
  const first = phones[0]?.model;
  const second = phones[1]?.model;
  const stand = useMemo(() => {
    const models = [first, second].filter((model) => model !== undefined);
    return room === null ? null : standOf(models, orientation, room, front);
  }, [first, second, orientation, room, front]);
  const alone = stand?.way === 'one';

  const both = phones.length > 1;
  const settled = stand !== null;
  useEffect(() => {
    if (!settled) return;
    onSeen(front);
    if (both && !alone) onSeen(1 - front);
  }, [settled, both, alone, front, onSeen]);

  // Where one is shown at a time, the one the thread's agent works on comes in front.
  const hidden = alone ? (phones[1 - front]?.pageId ?? null) : null;
  const worked = useBrowserTab(hidden ?? 'none')?.agent ?? null;
  const acting = worked !== null && worked.action !== null;
  useEffect(() => {
    if (acting) setChosen(1 - front);
  }, [acting, front]);

  const other = phones[1 - front]?.model;
  return (
    <div ref={area} className="dv-phones" data-way={stand?.way ?? 'row'}>
      {phones.map((phone, at) => {
        if (alone && at !== front) return null;
        return (
          <div key={phone.pageId ?? `place-${at}`} className="dv-stage" data-phone={phone.model.id}>
            <div className="dv-head">
              <Menu
                align="center"
                trigger={<ChevronControl size={24} icon="smartphone" label={phone.model.name} />}
              >
                <MenuRadioGroup<string>
                  value={phone.model.id}
                  onValueChange={(id) => onModel(at, id)}
                >
                  {/* The iPhones, then the Android phones: one line between the two. */}
                  {PHONES.map((model, index) => (
                    <Fragment key={model.id}>
                      {index > 0 && PHONES[index - 1]?.platform !== model.platform && (
                        <MenuSeparator />
                      )}
                      <MenuRadioItem value={model.id} icon="smartphone">
                        {model.name}
                      </MenuRadioItem>
                    </Fragment>
                  ))}
                </MenuRadioGroup>
                {phones.length > 1 && (
                  <>
                    <MenuSeparator />
                    <MenuItem icon="x" onSelect={() => onRemove(at)}>
                      {s.removePhone}
                    </MenuItem>
                  </>
                )}
              </Menu>
              {alone && other !== undefined && (
                <Button size={24} className="dv-other" onClick={() => setChosen(1 - front)}>
                  {other.name}
                </Button>
              )}
            </div>
            {phone.pageId === null || stand === null ? (
              <>
                <div className="dv-room" />
                <p className="dv-said" />
              </>
            ) : (
              <Phone
                pageId={phone.pageId}
                threadId={threadId}
                url={url}
                model={phone.model}
                orientation={orientation}
                appearance={appearance}
                scale={stand.scale}
                steady={steady}
                moving={moving}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A movement is over once the size it ended in has been read too: two pictures later. Until then
 * a phone is still its picture, or its page would be seen for a moment at the size it had.
 */
function useArriving(moving: boolean): boolean {
  const [arrived, setArrived] = useState(!moving);
  useEffect(() => {
    if (moving) {
      setArrived(false);
      return;
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setArrived(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [moving]);
  return moving || !arrived;
}

/**
 * The room the phones may take, what stands around each of them, and whether it keeps its size:
 * at once at the end of a movement, which has only one.
 */
function useRoom(
  area: RefObject<HTMLElement | null>,
  moving: boolean,
): { readonly room: Room | null; readonly steady: boolean } {
  const [room, setRoom] = useState<Room | null>(null);
  const [steady, setSteady] = useState(false);
  const moved = useRef(moving);
  moved.current = moving;
  useLayoutEffect(() => {
    const element = area.current;
    if (element === null) return;
    let timer = 0;
    let last = '';
    const read = (): void => {
      const style = getComputedStyle(element);
      const inside = (start: string, end: string): number =>
        Number.parseFloat(start) + Number.parseFloat(end);
      const width = Math.floor(element.clientWidth - inside(style.paddingLeft, style.paddingRight));
      const height = Math.floor(
        element.clientHeight - inside(style.paddingTop, style.paddingBottom),
      );
      const stage = element.querySelector<HTMLElement>('.dv-stage');
      const place = stage?.querySelector<HTMLElement>('.dv-room');
      const around =
        stage == null || place == null ? 0 : Math.ceil(stage.clientHeight - place.clientHeight);
      const next = { width, height, around, gap: Number.parseFloat(style.rowGap) || 0 };
      const key = `${width},${height},${around}`;
      if (key === last || width <= 0 || height <= 0) return;
      last = key;
      setRoom(next);
      window.clearTimeout(timer);
      setSteady(moved.current);
      if (!moved.current) timer = window.setTimeout(() => setSteady(true), SETTLE_MS);
    };
    const observer = new ResizeObserver(read);
    observer.observe(element);
    read();
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [area]);
  return { room, steady };
}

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
function Phone({
  pageId,
  threadId,
  url,
  model,
  orientation,
  appearance,
  scale,
  steady,
  moving,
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

  const body = phoneById(drawn.model);
  const frame = frameOf(body, drawn.orientation);
  const bezel = bezelAt(body, drawn.scale);
  const radius = frame.radius * drawn.scale;
  // Building: only while the glass waits for the app's first load.
  const note =
    !lit && told !== null && page?.loading === true
      ? s.building
      : told !== null && !told.insets
        ? s.noInsets
        : '';
  return (
    <>
      <div ref={box} className="dv-room">
        <div className="dv-phone" style={{ padding: bezel, borderRadius: radius + bezel }}>
          <div
            className="dv-screen"
            style={{
              // Whole pixels, never one more than the page draws: its edge would show under it.
              width: Math.floor(frame.width * drawn.scale),
              height: Math.floor(frame.height * drawn.scale),
              borderRadius: radius,
            }}
          >
            {lit && (
              <BrowserView
                tabId={pageId}
                covered={covered}
                moving={moving}
                radius={Math.round(radius)}
              />
            )}
            {lit && (
              <SidePointer
                tabId={pageId}
                threadId={threadId}
                agent={page?.agent ?? null}
                covered={covered || moving}
              />
            )}
          </div>
        </div>
      </div>
      <p className="dv-said">{note}</p>
    </>
  );
}
