/**
 * An agent's browser on the phone: the page it works on, live, with the agent's own pointer. Two
 * fingers, or a double press, look closer. Taken over, the page is the person's: a press is a
 * press there, a drag moves it, a field brings the phone's keyboard, and the agent waits until it
 * is given back.
 */
import {
  type MouseEvent as Click,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as Press,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AgentFace } from '../../renderer/features/agents/AgentFace';
import { agentPaint } from '../../renderer/features/agents/colors';
import { agentOf, useAgents } from '../../renderer/features/agents/store';
import { agentsStrings } from '../../renderer/features/agents/strings';
import { AgentPointer, restIn, useJustActed } from '../../renderer/layer/Pointer';
import { currentStrings, useStrings } from '../../renderer/lib/i18n';
import { Icon, type IconName } from '../../renderer/ui/Icon';
import { Spinner } from '../../renderer/ui/Spinner';
import type { Agent } from '../../shared/agents';
import {
  POCKET_SCREEN,
  type PocketField,
  type PocketKey,
  type PocketPage,
  type PocketScreen,
} from '../../shared/pocket';
import { host } from '../host';
import { Head, keepField, Wide } from '../parts/bits';
import { Choices } from '../parts/Pick';
import { pinched } from '../parts/pinch';
import { question } from '../parts/Question';
import { Sheet } from '../parts/Sheet';
import { say, sayWhy } from '../parts/toast';
import { visible } from '../parts/visible';
import { pocketStrings } from '../strings';
import { Acts } from './acts';
import {
  aimed,
  CLOSE,
  dragged,
  FIT,
  held,
  type Place,
  type Point,
  pointOf,
  type Size,
  tallOf,
  widthFor,
} from './glass';
import { type Fields, Keyboard } from './Keyboard';
import { type Drawn, useLook } from './look';

/** A finger that moved less than this pressed. */
const PRESS_PX = 8;
const DOUBLE_MS = 280;
/** A drag let go faster than this (px a ms) goes on by itself for a moment. */
const FAST = 0.35;
const GLIDE_MS = 80;
const GLIDE = 0.62;
/** Wider pictures are asked for once the fingers rest. */
const REST_MS = 250;

export function BrowserScreen({ id }: { readonly id: string }) {
  const agent = agentOf(useAgents(), id);
  return agent === null ? null : <Open agent={agent} />;
}

type List = Extract<PocketField, { kind: 'list' }>;

function Open({ agent }: { readonly agent: Agent }) {
  const s = useStrings(pocketStrings);
  const a = useStrings(agentsStrings);
  const status = useAgents().statuses[agent.id];
  const [first] = useState(() => widthOf(window.innerWidth, 1));
  const { page, size, pointer, canvas, failed, widen, put, acted, heard } = useLook(
    agent.id,
    first,
  );
  const mine = page?.holder === 'me';
  // A sign-in made at the computer is not shown: no picture of it comes, and none before it stays.
  const unseen = page?.signIn === true && page.holder === 'computer';
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<{ readonly tabId: string; readonly list: List } | null>(null);
  const fields = useRef<Fields>(null);
  const tabId = page?.tabId ?? null;

  // The window has the first word: it took the page from this phone.
  const was = useRef(page?.holder);
  useEffect(() => {
    if (was.current === 'me' && page?.holder === 'computer') say(s.tookBack);
    if (was.current === 'me' && page?.holder !== 'me') {
      fields.current?.away();
      setList(null);
    }
    was.current = page?.holder;
  }, [page?.holder, s]);

  const acts = useMemo(
    () =>
      tabId === null
        ? null
        : new Acts(
            {
              tap: (at) => host.call('pocket.screenTap', { tabId, ...at }).finally(heard),
              scroll: (at, by) =>
                host
                  .call('pocket.screenScroll', { tabId, ...at, dx: by.x, dy: by.y })
                  .finally(heard),
              type: (typed) => host.call('pocket.screenType', { tabId, ...typed }).finally(heard),
              key: (key) => host.call('pocket.screenKey', { tabId, key }).finally(heard),
            },
            { most: POCKET_SCREEN, everyMs: POCKET_SCREEN.dragMs, onError: tell },
          ),
    [tabId, heard],
  );

  const change = (call: Promise<PocketScreen>): void => {
    setBusy(true);
    call
      .then(put)
      .catch(sayWhy)
      .finally(() => setBusy(false));
  };
  const take = (): void => {
    if (tabId !== null) change(host.call('pocket.screenTake', { tabId }));
  };
  const giveBack = async (): Promise<void> => {
    if (page == null) return;
    // A sign-in was asked for: whether it was made is the person's word, as in the window.
    const signedIn = page.signIn
      ? await question({
          title: a.signedInAsk(siteOf(page.url)),
          choices: [
            { id: 'yes', label: a.yes, main: true },
            { id: 'no', label: a.no },
          ],
        })
      : 'yes';
    if (signedIn === null) return;
    change(
      host.call('pocket.screenGive', {
        tabId: page.tabId,
        ...(page.signIn ? { signedIn: signedIn === 'yes' } : {}),
      }),
    );
  };
  const key = (which: PocketKey): void => {
    acted();
    void acts?.key(which).then((field) => fields.current?.answer(field));
  };

  return (
    <div className="pk-web" style={agentPaint(agent.color)}>
      <Head
        title={agent.name}
        under={visible(page?.action ?? a.browser, s)}
        face={<AgentFace agent={agent} status={status} size={32} hint={false} />}
      />
      {page != null && <Address key={page.tabId} page={page} mine={mine} />}
      <div className="pk-glass" data-mine={mine ? '' : undefined}>
        {page != null && page.failed === null && !unseen ? (
          <Glass
            key={page.tabId}
            canvas={canvas}
            size={size?.tabId === page.tabId ? size : null}
            mine={mine}
            widen={widen}
            onScroll={(at, by) => {
              acted();
              acts?.scroll(at, by);
            }}
            onTap={(at, look) => {
              fields.current?.ready();
              acted();
              void acts?.tap(at).then((field) => {
                if (field?.kind === 'list') {
                  fields.current?.away();
                  setList({ tabId: page.tabId, list: field });
                  return;
                }
                fields.current?.answer(field);
                if (field !== null) look();
              });
            }}
          >
            {(zoomed) => (
              <Hand
                agent={agent}
                pointer={pointer}
                works={page.holder === 'agent' && status?.state === 'working'}
                // Not while it asks to be relieved: the page is the person's to act on then.
                away={page.holder !== 'agent' || page.request !== null}
                {...zoomed}
              />
            )}
          </Glass>
        ) : (
          <p className="pk-web-none">
            {failed ? (
              s.browserAway
            ) : page === undefined ? (
              <Spinner size={16} />
            ) : page === null ? (
              <>
                {a.nothingOpen}
                {!agent.paused && <small>{a.askToOpen(agent.name)}</small>}
              </>
            ) : unseen ? (
              s.signsInThere
            ) : (
              s.pageFailed
            )}
          </p>
        )}
      </div>
      {page != null && (
        <div className="pk-foot pk-act">
          {mine ? (
            <>
              <Keyboard
                ref={fields}
                onType={(typed) => {
                  acted();
                  acts?.type(typed);
                }}
                onKey={key}
                label={s.keys}
              />
              <Wide main busy={busy} onPress={() => void giveBack()}>
                {a.handBack}
              </Wide>
            </>
          ) : page.holder === 'agent' ? (
            <>
              {page.request !== null && (
                <p className="pk-web-asks">
                  <b>
                    {page.signIn
                      ? a.signInTitle(agent.name, siteOf(page.url))
                      : a.takeOverTitle(agent.name)}
                  </b>
                  {visible(page.request, s)}
                </p>
              )}
              <Wide main={page.request !== null} busy={busy} onPress={take}>
                {a.takeOver}
              </Wide>
            </>
          ) : (
            <p className="pk-quiet">
              <Icon name={page.holder === 'computer' ? 'laptop' : 'smartphone'} size={16} />
              {page.holder === 'computer' ? s.heldThere : s.heldByPhone}
            </p>
          )}
        </div>
      )}
      <Sheet open={list !== null && mine} onClose={() => setList(null)} label={s.choose}>
        {list !== null && (
          <Choices
            label={s.choose}
            value={String(list.list.chosen)}
            options={list.list.options.map((label, at) => ({
              id: String(at),
              label: visible(label, s),
            }))}
            onPick={(at) => {
              setList(null);
              host
                .call('pocket.screenChoose', { tabId: list.tabId, index: Number(at) })
                .catch(tell);
            }}
          />
        )}
      </Sheet>
    </div>
  );
}

const widthOf = (room: number, scale: number): number =>
  widthFor(room, scale, window.devicePixelRatio, POCKET_SCREEN.minWidth, POCKET_SCREEN.maxWidth);

function tell(error: unknown): void {
  const s = currentStrings(pocketStrings);
  switch ((error as { readonly code?: unknown }).code) {
    // The page changed hands, or was put away: the screen itself says so.
    case 'pocket.not_held':
    case 'pocket.away':
    case 'disconnected':
      return;
    case 'pocket.not_found':
      say(s.pageChanged, 'error');
      return;
    case 'pocket.busy':
      say(s.pageBusy, 'error');
      return;
    case 'pocket.page':
      say(s.pageRefused, 'error');
      return;
    default:
      sayWhy(error);
  }
}

// -------------------------------------------------------------------- the address

/** The site by its own name on the web: the one word of an address that says whose it is. */
function siteOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Whose page it is, the one thing a page cannot draw for itself: its site's name alone, in sight
 * also while one writes. A long one gives way at its start, since its end is what says whose it is.
 */
function Site({ url }: { readonly url: string }) {
  const a = useStrings(agentsStrings);
  const site = siteOf(url);
  const plain = url.startsWith('http:');
  if (site === '' || url === 'about:blank')
    return <span className="pk-web-site">{a.emptyPage}</span>;
  return (
    <span className="pk-web-site">
      <Icon name={plain ? 'lock-open' : 'lock'} size={14} />
      <span>
        <bdi dir="ltr">{site}</bdi>
      </span>
    </span>
  );
}

function Address({ page, mine }: { readonly page: PocketPage; readonly mine: boolean }) {
  const a = useStrings(agentsStrings);
  const field = useRef<HTMLInputElement>(null);
  /** What is being written; null: the address is only read. */
  const [text, setText] = useState<string | null>(null);
  const { tabId } = page;
  const go = (action: 'back' | 'forward' | 'reload' | 'stop'): void => {
    host.call('pocket.screenGo', { tabId, action }).catch(tell);
  };
  const open = (event: FormEvent): void => {
    event.preventDefault();
    const url = (text ?? '').trim();
    field.current?.blur();
    if (url === '') return;
    host.call('pocket.screenOpen', { tabId, url }).catch(tell);
  };
  const button = (icon: IconName, label: string, on: boolean, press: () => void) => (
    <button
      type="button"
      className="pk-web-go"
      aria-label={label}
      disabled={!on}
      onPointerDown={keepField}
      onClick={press}
    >
      <Icon name={icon} size={20} />
    </button>
  );
  return (
    <div className="pk-web-bar">
      {mine && button('arrow-left', a.goBack, page.canGoBack, () => go('back'))}
      {mine && button('arrow-right', a.goForward, page.canGoForward, () => go('forward'))}
      <form className="pk-web-at" data-loading={page.loading ? '' : undefined} onSubmit={open}>
        {text === null && <Site url={page.url} />}
        {mine && (
          <input
            ref={field}
            value={text ?? ''}
            aria-label={a.pageAddress}
            inputMode="url"
            enterKeyHint="go"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            maxLength={POCKET_SCREEN.address}
            onFocus={(event) => {
              setText(page.url);
              const { currentTarget } = event;
              requestAnimationFrame(() => currentTarget.select());
            }}
            onChange={(event) => setText(event.currentTarget.value)}
            onBlur={() => setText(null)}
          />
        )}
      </form>
      {mine &&
        (page.loading
          ? button('x', a.stopLoading, true, () => go('stop'))
          : button('rotate-cw', a.reloadPage, true, () => go('reload')))}
    </div>
  );
}

// ------------------------------------------------------------------- the picture

interface Zoomed {
  /** The page's own size, and how many of the phone's pixels one of its takes before any zoom. */
  readonly size: Drawn;
  readonly unit: number;
}

interface GlassProps {
  readonly canvas: (element: HTMLCanvasElement | null) => void;
  readonly size: Drawn | null;
  readonly mine: boolean;
  readonly widen: (width: number) => void;
  readonly onScroll: (at: Point, by: Point) => void;
  /** `look`: brings that place close, once what was pressed turned out to be written in. */
  readonly onTap: (at: Point, look: () => void) => void;
  readonly children: (zoomed: Zoomed) => ReactNode;
}

function Glass({ canvas, size, mine, widen, onScroll, onTap, children }: GlassProps) {
  const box = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Size>({ width: 0, height: 0 });
  const [marks, setMarks] = useState<{ readonly n: number; readonly at: Point } | null>(null);
  const hand = useRef({
    place: FIT,
    from: FIT,
    fingers: new Map<number, Point>(),
    start: { x: 0, y: 0, apart: 0 },
    /** What of this drag the page has moved already. */
    given: { x: 0, y: 0 },
    on: null as Point | null,
    last: { x: 0, y: 0, at: 0 },
    speed: { x: 0, y: 0 },
    moved: false,
    tapped: Number.NEGATIVE_INFINITY,
    /** The place on the page that stays in sight while the keyboard comes. */
    aim: null as { readonly at: Point; readonly scale: number } | null,
  });
  const now = useRef({ size, room });
  now.current = { size, room };
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const glide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const put = useCallback(
    (place: Place, settles = false): void => {
      hand.current.place = place;
      const element = sheet.current;
      if (element === null) return;
      element.toggleAttribute('data-settles', settles);
      element.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.scale})`;
      element.style.setProperty('--pk-zoom', String(place.scale));
      clearTimeout(rest.current);
      rest.current = setTimeout(() => {
        if (now.current.room.width > 0) widen(widthOf(now.current.room.width, place.scale));
      }, REST_MS);
    },
    [widen],
  );
  useEffect(
    () => () => {
      clearTimeout(rest.current);
      clearTimeout(glide.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const read = (): void =>
      setRoom((was) =>
        was.width === element.clientWidth && was.height === element.clientHeight
          ? was
          : { width: element.clientWidth, height: element.clientHeight },
      );
    read();
    const watch = new ResizeObserver(read);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  // The room changed (the keyboard, mostly), or the page did: what was looked at stays in sight.
  useLayoutEffect(() => {
    if (size === null || room.width === 0) return;
    const { aim, place } = hand.current;
    put(aim === null ? held(place, size, room) : aimed(aim.at, aim.scale, size, room), true);
  }, [size, room, put]);

  const inRoom = (event: { readonly clientX: number; readonly clientY: number }): Point => {
    const side = box.current?.getBoundingClientRect();
    return { x: event.clientX - (side?.left ?? 0), y: event.clientY - (side?.top ?? 0) };
  };
  const middle = (): Point & { readonly apart: number } => {
    const [one, two] = [...hand.current.fingers.values()];
    if (one === undefined) return { x: 0, y: 0, apart: 0 };
    if (two === undefined) return { ...one, apart: 0 };
    return {
      x: (one.x + two.x) / 2,
      y: (one.y + two.y) / 2,
      apart: Math.hypot(one.x - two.x, one.y - two.y),
    };
  };
  const begin = (): void => {
    const at = middle();
    hand.current.from = hand.current.place;
    hand.current.start = at;
    hand.current.given = { x: 0, y: 0 };
  };

  const down = (event: Press): void => {
    event.currentTarget.setPointerCapture(event.pointerId);
    clearTimeout(glide.current);
    const held = hand.current;
    const at = inRoom(event);
    held.fingers.set(event.pointerId, at);
    if (held.fingers.size === 1) {
      held.moved = false;
      held.speed = { x: 0, y: 0 };
      held.last = { ...at, at: event.timeStamp };
      held.on = size === null ? null : pointOf(at, held.place, size, room);
    }
    begin();
  };
  const move = (event: Press): void => {
    const h = hand.current;
    if (size === null || !h.fingers.has(event.pointerId)) return;
    const at = inRoom(event);
    h.fingers.set(event.pointerId, at);
    const centre = middle();
    const by = { x: centre.x - h.start.x, y: centre.y - h.start.y };
    if (h.fingers.size > 1) {
      h.moved = true;
      h.aim = null;
      put(
        held(
          pinched(h.from, h.start, centre, centre.apart / Math.max(1, h.start.apart)),
          size,
          room,
        ),
      );
      return;
    }
    if (!h.moved && Math.hypot(by.x, by.y) <= PRESS_PX) return;
    h.moved = true;
    h.aim = null;
    const passed = Math.max(1, event.timeStamp - h.last.at);
    h.speed = {
      x: 0.6 * ((at.x - h.last.x) / passed) + 0.4 * h.speed.x,
      y: 0.6 * ((at.y - h.last.y) / passed) + 0.4 * h.speed.y,
    };
    h.last = { ...at, at: event.timeStamp };
    const { place, left } = dragged(h.from, by, size, room);
    put(place);
    give({ x: left.x - h.given.x, y: left.y - h.given.y }, place.scale);
    h.given = left;
  };
  /** What the picture itself could not go, the page goes. */
  const give = (by: Point, scale: number): void => {
    const { on } = hand.current;
    if (!mine || size === null || on === null || (by.x === 0 && by.y === 0)) return;
    const unit = (room.width / size.width) * scale;
    onScroll(on, { x: -by.x / unit, y: -by.y / unit });
  };
  const up = (event: Press): void => {
    const h = hand.current;
    h.fingers.delete(event.pointerId);
    if (h.fingers.size > 0) {
      begin();
      return;
    }
    if (!h.moved || size === null) return;
    const rested = event.timeStamp - h.last.at > 60;
    if (rested || event.type !== 'pointerup' || Math.hypot(h.speed.x, h.speed.y) < FAST) return;
    // Let go while it moved: it goes on, less and less.
    let speed = h.speed;
    const step = (): void => {
      const { place, left } = dragged(
        h.place,
        { x: speed.x * GLIDE_MS, y: speed.y * GLIDE_MS },
        size,
        room,
      );
      put(place, true);
      give(left, place.scale);
      speed = { x: speed.x * GLIDE, y: speed.y * GLIDE };
      if (Math.hypot(speed.x, speed.y) > 0.04) glide.current = setTimeout(step, GLIDE_MS);
    };
    step();
  };
  // A press is a click, and not the finger's end: only there may a phone bring its keyboard.
  const press = (event: Click): void => {
    const h = hand.current;
    // One handed on by the edge of the screen has no finger of its own here.
    if ((h.moved && event.nativeEvent.isTrusted) || size === null) return;
    const finger = inRoom(event);
    const at = pointOf(finger, h.place, size, room);
    if (mine) {
      if (at === null) return;
      setMarks((last) => ({ n: (last?.n ?? 0) + 1, at }));
      onTap(at, () => {
        const scale = Math.max(h.place.scale, CLOSE);
        h.aim = { at, scale };
        put(aimed(at, scale, now.current.size ?? size, now.current.room), true);
      });
      return;
    }
    const again = event.timeStamp - h.tapped < DOUBLE_MS;
    h.tapped = again ? Number.NEGATIVE_INFINITY : event.timeStamp;
    if (!again) return;
    h.aim = null;
    if (h.place.scale > 1.05 || at === null) put(held(FIT, size, room), true);
    else put(held(pinched(h.place, finger, finger, CLOSE), size, room), true);
  };

  const unit = size === null ? 0 : room.width / size.width;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the page under it is worked with a finger
    // biome-ignore lint/a11y/useKeyWithClickEvents: and its keys are the keyboard's own
    <div
      ref={box}
      className="pk-glass-room"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onClick={press}
    >
      <div
        ref={sheet}
        className="pk-glass-sheet"
        style={{ height: size === null ? undefined : tallOf(size, room) } as CSSProperties}
      >
        <canvas ref={canvas} data-drawn={size === null ? undefined : ''} />
        {size !== null && children({ size, unit })}
        {marks !== null && mine && size !== null && (
          <i
            key={marks.n}
            className="pk-glass-mark"
            style={{ left: marks.at.x * unit, top: marks.at.y * unit }}
          />
        )}
      </div>
      {size === null && (
        <span className="pk-web-none">
          <Spinner size={16} />
        </span>
      )}
    </div>
  );
}

/** The agent's own pointer, as the window draws it. */
function Hand({
  agent,
  pointer,
  works,
  away,
  size,
  unit,
}: Zoomed & {
  readonly agent: Agent;
  readonly pointer: Parameters<typeof AgentPointer>[0]['state'];
  readonly works: boolean;
  readonly away: boolean;
}) {
  const acted = useJustActed(pointer);
  return (
    <AgentPointer
      state={pointer}
      rest={restIn({ width: size.width * unit, height: size.height * unit })}
      scale={unit}
      shown={!away && (works || acted)}
      name={agent.name}
      color={agent.color}
      small
    />
  );
}
