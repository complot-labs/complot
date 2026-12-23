import {
  type CSSProperties,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { type DeskLayout, isPhoneLeaf } from '../../../../shared/desk';
import { useStrings } from '../../../lib/i18n';
import { watchOnScreen } from '../../../lib/on-screen';
import { onWindowVisibility } from '../../../lib/visibility';
import { MOTION } from '../../../styles/motion';
import { ContextMenu } from '../../../ui';
import { coverBrowserViews } from '../../browser/views';
import { follow } from './drag';
import './grid.css';
import { answerKeys } from './keys';
import { Landing } from './Landing';
import {
  allLeaves,
  type Box,
  cleanLayout,
  focusLeaf,
  focusOf,
  type Gutter,
  landingBox,
  leafAt,
  leavesOf,
  NO_LAYOUT,
  nearestLeaf,
  neighbour,
  ownShapes,
  pageOf,
  pulled,
  putLeaf,
  sideAt,
  sizeSplit,
  swapLeaves,
  takesMore,
  turnTo,
  wholesAfter,
  zoneAt,
} from './model';
import { HEAD, Mover } from './mover';
import { Pages } from './Pages';
import { type Hands, Pane, PaneItems, paneId } from './Pane';
import type { DeskGridProps, DeskLanding, DeskLeaf, DeskZone } from './props';
import { type DeskRoom, gridRoom, type PhoneShape, type PhoneShapes } from './room';
import { passedOver, type Scene, STRIP, sceneOf, stepsOf } from './scene';
import { gridStrings } from './strings';

/** A press on a head carries the terminal once it has travelled this far. */
const CARRY_AFTER = 6;
/** One step of an arrow key on a handle, in pixels. */
const NUDGE = 16;
/** The window is being sized while its last word of it is this fresh. */
const WINDOW_REST_MS = 150;
/** Longer than a dialog takes to go. */
const KEYS_AGAIN_MS = 320;
/** The ghost turns to the other side of the pointer this far from the window's edge. */
const GHOST_ROOM = 300;

interface Looks {
  readonly found: ReadonlyMap<string, DeskLeaf>;
  /** Of the phones among them, a line each: the same words, the same shapes. */
  readonly shaped: string;
  /** The places a page can be in. */
  readonly pages: readonly string[];
  /** The ids the caller no longer knows, a line each. */
  readonly gone: string;
}

function looksOf({ layout, leaf }: DeskGridProps): Looks {
  const found = new Map<string, DeskLeaf>();
  let gone = '';
  let shaped = '';
  const pages: string[] = [];
  for (const id of allLeaves(layout)) {
    const look = leaf(id);
    if (look === null) {
      gone += `${id}\n`;
      continue;
    }
    found.set(id, look);
    if (look.page === true) pages.push(id);
    const { shape } = look;
    if (shape !== undefined) shaped += `${shape.w} ${shape.h} ${shape.most} ${id}\n`;
  }
  return { found, gone, shaped, pages };
}

function shapesOf(shaped: string): PhoneShapes {
  const shapes = new Map<string, PhoneShape>();
  for (const line of shaped.split('\n').filter((one) => one !== '')) {
    const [w, h, most, ...id] = line.split(' ');
    shapes.set(id.join(' '), { w: Number(w), h: Number(h), most: Number(most) });
  }
  return shapes;
}

const keysAreNowhere = (): boolean =>
  document.activeElement === null || document.activeElement === document.body;

type Aim =
  | { readonly leaf: string; readonly zone: DeskZone | 'center' }
  | { readonly page: number };

interface Lift {
  /** The leaf carried; null for something from outside the grid. */
  readonly id: string | null;
  readonly aim: Aim | null;
}

const NONE: ReadonlySet<string> = new Set();
/** Which ones had the full size of their page, by screen: kept while the app runs. */
const keptWholes = new Map<string, ReadonlySet<string>>();

const sameAim = (a: Aim | null, b: Aim | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    ('page' in a
      ? 'page' in b && a.page === b.page
      : 'leaf' in b && a.leaf === b.leaf && a.zone === b.zone));

let windowSized = Number.NEGATIVE_INFINITY;
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    windowSized = performance.now();
  });
}

let easing = '';
/** `--ease-move`, read once. */
function easeMove(): string {
  if (easing === '') {
    easing = getComputedStyle(document.documentElement).getPropertyValue('--ease-move').trim();
  }
  return easing === '' ? 'ease' : easing;
}

/** How long a place takes to where it goes: nothing for the keyboard, nor with reduced motion. */
function moveMs(): number {
  const { input, motion, window: seen } = document.documentElement.dataset;
  return input === 'key' || motion === 'reduce' || seen === 'hidden' ? 0 : MOTION.place;
}

/** Whether what sizes the grid now is a hand on an edge, or the window: it follows, it does not travel. */
const sizedByHand = (root: HTMLElement): boolean =>
  document.documentElement.dataset.resizing !== undefined ||
  performance.now() - windowSized < WINDOW_REST_MS ||
  root.closest('[data-still]') !== null;

/**
 * The screen of terminals: where each one stands, the pages, and every way of moving them. The
 * layout is the caller's; the grid only asks for the next one. How it gets there is `mover.ts`'s.
 */
export function DeskGrid(props: DeskGridProps) {
  const { place, layout: given, onLayout, onSplit, onClose, onHide, onLeave, handle } = props;
  const s = useStrings(gridStrings);
  const root = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const gutters = useRef(new Map<string, HTMLElement>());
  const [mover] = useState(() => new Mover());
  const [size, setSize] = useState<DeskRoom | null>(null);
  const [lift, setLift] = useState<Lift | null>(null);
  /** The one whose head the menu was asked on. */
  const [aimed, setAimed] = useState<string | null>(null);

  // ----------------------------------------------------------- what is there

  // The caller is asked when it has something to say. What the grid does by itself (something
  // carried, a menu, its own size) draws none of the places again.
  const asked = useRef<{ props: DeskGridProps; looks: Looks } | null>(null);
  if (asked.current?.props !== props) asked.current = { props, looks: looksOf(props) };
  const { found: looks, gone, shaped, pages: holdPages } = asked.current.looks;
  const shapes = useMemo(() => shapesOf(shaped), [shaped]);
  const layout = useMemo(() => {
    const lost = new Set(gone.split('\n'));
    return cleanLayout(given, (id) => !lost.has(id));
  }, [given, gone]);
  // A leaf that is gone gives its place back: the caller hears of it, once.
  const told = useRef<DeskLayout | null>(null);
  useEffect(() => {
    if (layout === given || told.current === layout) return;
    told.current = layout;
    onLayout(layout);
  }, [layout, given, onLayout]);

  const [seen, setSeen] = useState(() => ({
    place,
    layout,
    wholes: keptWholes.get(place) ?? NONE,
  }));
  let wholes = seen.wholes;
  if (seen.place !== place || seen.layout !== layout) {
    wholes =
      seen.place === place
        ? wholesAfter(seen.wholes, seen.layout, layout)
        : (keptWholes.get(place) ?? NONE);
    setSeen({ place, layout, wholes });
  }
  useEffect(() => {
    keptWholes.set(place, wholes);
  }, [place, wholes]);

  const scene = useMemo(
    () => (size === null ? null : sceneOf(place, layout, wholes, { ...size, shapes })),
    [place, layout, wholes, size, shapes],
  );

  // ------------------------------------------------------------ the movement

  /** What is on screen, or on its way there: what the next movement starts from. */
  const last = useRef<Scene | null>(null);
  /** The one let go just now, over the others while it goes to its place. */
  const carried = useRef<string | null>(null);
  /** What sized the grid, when that is what this drawing is for. */
  const sized = useRef<{ live: boolean; shift: { x: number; y: number } } | null>(null);
  const sizing = useRef<{ stop: () => void } | null>(null);
  const holding = useRef(holdPages);
  holding.current = holdPages;
  /** Known without asking the browser, which would lay the page out to say it. */
  const onScreen = useRef(true);
  useEffect(() => {
    if (root.current === null) return;
    return watchOnScreen(root.current, (now) => {
      onScreen.current = now;
    });
  }, []);

  useLayoutEffect(() => {
    if (scene === null) return;
    const before = last.current;
    if (before === scene) return;
    last.current = scene;
    const by = sized.current;
    sized.current = null;
    // Something else changed what a hand was sizing: the hand is over.
    sizing.current?.stop();
    const same = before !== null && before.place === scene.place;
    const from = same
      ? before
      : { ...scene, layout: NO_LAYOUT, boxes: new Map<string, Box>(), shown: NONE, whole: null };
    mover.keys = focusOf(scene.layout);
    mover.shapes = shapes;
    const steps = stepsOf(from, scene, carried.current);
    const passed = holding.current.length === 0 ? NONE : passedOver(steps, from);
    mover.passed = new Set(holding.current.filter((id) => passed.has(id)));
    mover.go(steps, {
      // Put away with its section it has no clock: it is there when it shows again.
      ms: same && by?.live !== true && onScreen.current ? moveMs() : 0,
      easing: easeMove(),
      ...(by === null ? {} : by),
    });
    carried.current = null;
    // A hand may have left them elsewhere, which React does not know of.
    placeGutters(gutters.current, scene);
    gridRoom.set(scene.room);
  }, [scene, mover, shapes]);

  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    let stood = element.getBoundingClientRect();
    let had: DeskRoom = { w: 0, h: 0 };
    /** The new size, when there is one. */
    const measure = (): DeskRoom | null => {
      const box = element.getBoundingClientRect();
      const next = { w: Math.floor(box.width), h: Math.floor(box.height) };
      if (next.w <= 0 || next.h <= 0) return null;
      const shift = { x: stood.left - box.left, y: stood.top - box.top };
      stood = box;
      if (next.w === had.w && next.h === had.h) return null;
      had = next;
      sized.current = { live: sizedByHand(element), shift };
      return next;
    };
    const first = measure();
    if (first !== null) setSize(first);
    const watch = new ResizeObserver(() => {
      const next = measure();
      // In the frame that sized it, before that frame is drawn.
      if (next !== null) flushSync(() => setSize(next));
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const undo = onWindowVisibility((now) => {
      if (now === 'hidden') mover.finish();
    });
    return () => {
      undo();
      mover.dispose();
    };
  }, [mover]);

  // ---------------------------------------------------------------- the keys

  /** Puts the keyboard inside a place, as soon as there is something there that takes it. */
  const keysIn = (id: string): void => {
    let tries = 30;
    const look = (): void => {
      const pane = root.current?.querySelector<HTMLElement>(`#${CSS.escape(paneId(id))}`);
      const body = pane?.querySelector<HTMLElement>(':scope > .desk-body');
      if (pane == null || body == null) return;
      const active = document.activeElement;
      if (body.contains(active)) return;
      const taker = body.querySelector<HTMLElement>('.xterm-helper-textarea, [data-desk-keys]');
      taker?.focus({ preventScroll: true });
      if (taker !== null && document.activeElement !== taker) {
        taker
          .querySelector<HTMLElement>('button, input, textarea, [tabindex]:not([tabindex="-1"])')
          ?.focus({ preventScroll: true });
      }
      if (body.contains(document.activeElement)) return;
      // Not there yet: the place itself holds them meanwhile, and nobody else takes them.
      if (tries === 30) pane.focus({ preventScroll: true });
      if (--tries > 0) {
        requestAnimationFrame(() => {
          if (document.activeElement === pane) look();
        });
      }
    };
    look();
  };

  const wants = focusOf(layout);
  const had = useRef<{ wants: string | null; place: string } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: asked again whenever the screen changes, a place that went included
  useLayoutEffect(() => {
    const element = root.current;
    const before = had.current;
    had.current = { wants, place };
    if (wants === null || element === null || scene === null) return;
    if (!onScreen.current) return;
    const same = before !== null && before.wants === wants && before.place === place;
    if (!same || keysAreNowhere()) {
      const active = document.activeElement;
      const field = active?.closest('input, textarea, [contenteditable="true"]') != null;
      const marks = active?.closest('[role="tablist"]') != null;
      // Unless someone writes somewhere else, or walks the page marks with the arrows.
      if (!(element.contains(active) ? marks : field)) keysIn(wants);
    }
  }, [wants, place, scene]);
  // The browser takes the keys from a place that has gone from the screen a moment after it has,
  // and so does a question that was asked about it as it closes: then they are given again.
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | undefined;
    mover.onRest = () => {
      clearTimeout(later);
      later = setTimeout(() => {
        const { keys } = mover;
        if (keys !== null && onScreen.current && keysAreNowhere()) latest.current?.keysIn(keys);
      }, KEYS_AGAIN_MS);
    };
    return () => {
      clearTimeout(later);
      mover.onRest = null;
    };
  }, [mover]);

  // ------------------------------------------------------ what a hand can do

  const fullSize = (id: string): void => {
    const at = pageOf(layout, id);
    const page = layout.pages[at];
    if (page === undefined || typeof page.tree === 'string') return;
    const next = new Set(wholes);
    const mine = leavesOf(page.tree);
    const was = mine.some((one) => next.delete(one));
    if (!was) next.add(id);
    setSeen((old) => ({ ...old, wholes: next }));
    if (wants !== id) onLayout(focusLeaf(layout, id));
  };

  const letGo = (id: string, aim: Aim): void => {
    const next =
      'page' in aim
        ? putLeaf(layout, id, { page: aim.page })
        : aim.zone === 'center'
          ? swapLeaves(layout, id, aim.leaf)
          : putLeaf(layout, id, { beside: { leaf: aim.leaf, zone: aim.zone } });
    if (next === layout) return;
    carried.current = id;
    onLayout(next);
  };

  /** What something would land on, at a point of the window. */
  const aimAt = (id: string | null, x: number, y: number): Aim | null => {
    const element = root.current;
    if (element === null || scene === null) return null;
    const chip = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>('[data-desk-page]')
      ?.getAttribute('data-desk-page');
    const from = id === null ? -1 : pageOf(layout, id);
    if (chip != null) {
      const page = Number(chip);
      return page !== from && takesMore(layout.pages[page]) ? { page } : null;
    }
    const box = element.getBoundingClientRect();
    const px = x - box.left;
    const py = y - box.top;
    if (px < 0 || py < 0 || px >= box.width || py >= box.height) return null;
    if (layout.pages.length === 0) return { page: 0 };
    const { whole, boxes, spots } = scene;
    const places = whole === null ? spots : new Map([[whole, boxes.get(whole) as Box]]);
    // Beside the phones of a page that has only them there is room: the nearest is meant.
    const over = leafAt(places, px, py) ?? nearestLeaf(places, px, py);
    if (over === null || over === id) return null;
    const under = places.get(over) as Box;
    if (from === layout.at) return { leaf: over, zone: zoneAt(under, px, py) };
    if (!takesMore(layout.pages[layout.at])) return null;
    return { leaf: over, zone: sideAt(under, px, py) };
  };

  /** The drag under way: where it is, and how to call it off. */
  const flight = useRef<{ id: string; x: number; y: number; stop: () => void } | null>(null);

  const placeGhost = (): void => {
    const at = flight.current;
    const element = ghost.current;
    if (at === null || element === null) return;
    const left = at.x > window.innerWidth - GHOST_ROOM;
    element.style.transform = `translate(${at.x + (left ? -12 : 12)}px, ${at.y + 10}px)${left ? ' translateX(-100%)' : ''}`;
  };

  const carry = (id: string, pointerId: number, x: number, y: number): void => {
    const element = root.current;
    if (element === null || flight.current !== null) return;
    flight.current = { id, x, y, stop: () => undefined };
    setLift({ id, aim: now.current.aimAt(id, x, y) });
    flight.current.stop = follow(
      element,
      { pointerId },
      {
        move: (toX, toY) => {
          const at = flight.current;
          if (at === null) return;
          at.x = toX;
          at.y = toY;
          placeGhost();
          const aim = now.current.aimAt(id, toX, toY);
          setLift((old) => (old !== null && sameAim(old.aim, aim) ? old : { id, aim }));
        },
        end: (at) => {
          flight.current = null;
          setLift(null);
          if (at === null || !now.current.has(id)) return;
          const aim = now.current.aimAt(id, at.x, at.y);
          if (aim !== null) return now.current.letGo(id, aim);
          const over = document.elementFromPoint(at.x, at.y);
          if (over !== null && !element.contains(over)) now.current.onLeave?.(id, over);
        },
      },
    );
  };

  /** A press on a head: a press still, until it has travelled. */
  const press = (id: string, event: React.PointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || event.pointerType === 'touch') return;
    const { pointerId, clientX, clientY } = event;
    const onMove = (move: PointerEvent): void => {
      if (move.pointerId !== pointerId) return;
      if ((move.buttons & 1) === 0) {
        stop();
        return;
      }
      if (Math.hypot(move.clientX - clientX, move.clientY - clientY) < CARRY_AFTER) return;
      stop();
      carry(id, pointerId, move.clientX, move.clientY);
    };
    const stop = (): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
  };

  // What is under the pointer may have moved, or gone, without the pointer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at again when the screen changes
  useLayoutEffect(() => {
    const at = flight.current;
    if (at === null) return;
    if (pageOf(layout, at.id) < 0) return at.stop();
    placeGhost();
    const aim = aimAt(at.id, at.x, at.y);
    setLift((old) => (old !== null && sameAim(old.aim, aim) ? old : { id: at.id, aim }));
  }, [scene, lift?.id]);
  // Whatever a hand is at when the grid goes is over, and what it had put aside is back.
  useEffect(
    () => () => {
      flight.current?.stop();
      sizing.current?.stop();
    },
    [],
  );

  // A web page is a native view: it would be drawn over the ghost and over where it lands.
  const carrying = lift !== null;
  useEffect(() => (carrying ? coverBrowserViews() : undefined), [carrying]);

  // ----------------------------------------------- carried in from outside

  useImperativeHandle(
    handle,
    () => ({
      over: (x: number, y: number): DeskLanding | null => {
        const aim = now.current.aimAt(null, x, y);
        setLift((old) =>
          old !== null && old.id === null && sameAim(old.aim, aim) ? old : { id: null, aim },
        );
        if (aim === null || 'page' in aim) return aim;
        return aim.zone === 'center' ? null : { leaf: aim.leaf, zone: aim.zone };
      },
      out: () => setLift((old) => (old?.id === null ? null : old)),
    }),
    [],
  );
  const foreign = lift !== null && lift.id === null;
  useEffect(() => {
    if (!foreign) return;
    const out = (): void => setLift((old) => (old?.id === null ? null : old));
    window.addEventListener('blur', out);
    return () => window.removeEventListener('blur', out);
  }, [foreign]);

  // --------------------------------------------------- sizing by a handle

  /** Draws the page with one of its handles elsewhere, without the caller: it hears of the end. */
  const draw = (next: Scene, ms: number): void => {
    const before = last.current as Scene;
    last.current = next;
    mover.passed = NONE;
    mover.go(stepsOf(before, next), { ms, easing: easeMove(), live: ms === 0 });
    placeGutters(gutters.current, next);
  };

  const pull = (gutter: Gutter, event: React.PointerEvent<HTMLElement>): void => {
    const element = root.current;
    if (event.button !== 0 || element === null || scene === null || sizing.current !== null) return;
    event.preventDefault();
    const row = gutter.dir === 'row';
    const start = row ? event.clientX : event.clientY;
    const handle = event.currentTarget;
    const uncover = coverBrowserViews();
    let next = scene;
    let told = false;
    mover.finish();
    // On the grid alone: a mark on the root of the page would style every element of it again.
    handle.dataset.held = '';
    element.dataset.sizing = gutter.dir;
    const stop = follow(element, event, {
      move: (x, y) => {
        const lengths = pulled(gutter, (row ? x : y) - start);
        const sizedLayout = sizeSplit(layout, gutter.path, lengths, scene.room);
        if (sizedLayout === next.layout) return;
        next = sceneOf(place, sizedLayout, wholes, scene.size);
        draw(next, 0);
      },
      end: (_, escaped) => {
        sizing.current = null;
        delete handle.dataset.held;
        delete element.dataset.sizing;
        uncover();
        if (told) return;
        if (escaped) draw(scene, moveMs());
        else if (next.layout !== scene.layout) now.current.onLayout(next.layout);
      },
    });
    sizing.current = {
      stop: () => {
        told = true;
        stop();
      },
    };
  };

  /** The two neighbours of a handle at these lengths. */
  const sizeTo = (gutter: Gutter, lengths: readonly number[]): void => {
    if (scene === null) return;
    const next = sizeSplit(layout, gutter.path, lengths, scene.room);
    if (next !== layout) onLayout(next);
  };
  /** Two terminals share what they have; beside a phone, it has its own shape again. */
  const halve = (gutter: Gutter): void => {
    if (gutter.phones !== 'none') {
      const next = scene === null ? layout : ownShapes(layout, gutter.path, scene.room);
      if (next !== layout) onLayout(next);
      return;
    }
    const [one = 0, two = 0] = gutter.lengths.slice(gutter.at, gutter.at + 2);
    sizeTo(gutter, pulled(gutter, (one + two) / 2 - one));
  };

  // ------------------------------------------------------------- the seams

  // What a pointer, a key or the panel asks for later acts on the screen there is then.
  const now = useRef({ aimAt, letGo, onLeave, onLayout, has: (_: string): boolean => false });
  now.current = {
    aimAt,
    letGo,
    onLeave,
    onLayout,
    has: (id) => pageOf(layout, id) >= 0,
  };

  const latest = useRef<Hands | null>(null);
  latest.current = {
    take: (id) => {
      if (wants !== id) onLayout(focusLeaf(layout, id));
    },
    press,
    keysIn,
    split: onSplit,
    fullSize,
    toPage: (id, page) => letGo(id, { page }),
    close: onClose,
    hide: (id) => onHide?.(id),
    items: (id) => {
      const look = looks.get(id);
      const page = pageOf(layout, id);
      if (look === undefined || page < 0) return null;
      return (
        <PaneItems
          id={id}
          leaf={look}
          hands={hands}
          many={typeof layout.pages[page]?.tree !== 'string'}
          whole={wholes.has(id)}
          page={page}
          pages={layout.pages.length}
        />
      );
    },
  };
  const [hands] = useState<Hands>(() => {
    const its = (): Hands => latest.current as Hands;
    return {
      take: (id) => its().take(id),
      press: (id, event) => its().press(id, event),
      keysIn: (id) => its().keysIn(id),
      split: (id, zone) => its().split(id, zone),
      fullSize: (id) => its().fullSize(id),
      toPage: (id, page) => its().toPage(id, page),
      close: (id) => its().close(id),
      hide: (id) => its().hide(id),
      items: (id) => its().items(id),
    };
  });

  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const closable = (id: string): boolean => looks.get(id)?.closable !== false;
    return answerKeys(element, {
      go: (zone) => {
        const next = wants === null || scene === null ? null : neighbour(scene.spots, wants, zone);
        if (next !== null) onLayout(focusLeaf(layout, next));
      },
      split: (zone) => {
        if (wants !== null && closable(wants)) onSplit(wants, zone);
      },
      close: () => {
        if (wants !== null && closable(wants)) onClose(wants);
      },
      fullSize: () => {
        if (wants !== null) fullSize(wants);
      },
      turn: (by) => {
        const next = turnTo(layout, layout.at + by);
        if (next !== layout) onLayout(next);
      },
      carry: (by) => {
        const to = layout.at + by;
        if (wants !== null && to >= 0 && takesMore(layout.pages[to])) letGo(wants, { page: to });
      },
    });
  });

  // --------------------------------------------------------------- drawing

  const ids = [...looks.keys()].filter((id) => pageOf(layout, id) >= 0).sort();
  const aim = lift?.aim ?? null;
  const landing = scene === null || aim === null ? null : landingIn(scene, aim, lift?.id ?? null);
  const lifted = lift === null || lift.id === null ? undefined : looks.get(lift.id);
  const strip =
    layout.pages.length > 1 ||
    (lift !== null && (lift.id === null ? layout.pages.length > 0 : looks.size > 1));

  const grid = (
    // biome-ignore lint/a11y/useSemanticElements: the places of the screen, not a set of fields
    <div
      ref={root}
      role="group"
      aria-label={s.terminals}
      className="desk-grid"
      // Read in the order they stand, whatever the order they were opened in.
      aria-owns={ids.length === 0 ? undefined : allLeaves(layout).map(paneId).join(' ')}
      data-lifting={lift === null ? undefined : ''}
      onContextMenu={(event) => {
        // The menu is a head's. Everywhere else the button is of what is there: a terminal pastes.
        const head = (event.target as Element).closest('.desk-head');
        const id = head?.closest<HTMLElement>('.desk-pane')?.dataset.leaf;
        if (id !== undefined) return setAimed(id);
        // The kit's trigger hands this with the event: it does not open.
        (event as { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
      }}
      style={{ '--desk-head': `${HEAD}px`, '--desk-strip': `${STRIP}px` } as CSSProperties}
    >
      {ids.map((id) => {
        const page = pageOf(layout, id);
        const own = layout.pages[page];
        return (
          <Pane
            key={id}
            id={id}
            leaf={looks.get(id) as DeskLeaf}
            mover={mover}
            hands={hands}
            focused={own !== undefined && focusOf({ pages: [own], at: 0 }) === id}
            many={typeof own?.tree !== 'string'}
            whole={wholes.has(id)}
            lifted={lift?.id === id}
          />
        );
      })}
      {scene?.gutters.map((gutter) => {
        const key = gutterKey(gutter);
        const row = gutter.dir === 'row';
        const [one = 0, two = 0] = gutter.lengths.slice(gutter.at, gutter.at + 2);
        return (
          // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the resize handle pattern; <hr> cannot hold a value
          <div
            key={key}
            ref={(element) => {
              if (element === null) gutters.current.delete(key);
              else gutters.current.set(key, element);
            }}
            role="separator"
            tabIndex={0}
            aria-label={s.resize}
            aria-orientation={row ? 'vertical' : 'horizontal'}
            aria-valuenow={Math.round((one * 100) / Math.max(1, one + two))}
            aria-valuemin={0}
            aria-valuemax={100}
            className="desk-gutter"
            data-dir={gutter.dir}
            style={boxStyle(gutter)}
            onPointerDown={(event) => pull(gutter, event)}
            onDoubleClick={() => halve(gutter)}
            onKeyDown={(event) => {
              const by = event.shiftKey ? 1 : NUDGE;
              const less = row ? 'ArrowLeft' : 'ArrowUp';
              const more = row ? 'ArrowRight' : 'ArrowDown';
              if (event.ctrlKey || event.altKey || event.metaKey) return;
              if (event.key === less) sizeTo(gutter, pulled(gutter, -by));
              else if (event.key === more) sizeTo(gutter, pulled(gutter, by));
              else if (event.key === 'Enter') halve(gutter);
              else return;
              event.preventDefault();
            }}
          />
        );
      })}
      {/* While a hand sizes, the pointer keeps its look over everything. */}
      <div className="desk-shield" />
      {landing !== null && (
        <Landing box={landing} still={document.documentElement.dataset.motion === 'reduce'} />
      )}
      {strip && (
        <Pages
          marks={layout.pages.map((page) => {
            const there = leavesOf(page.tree).map((id) => looks.get(id));
            return {
              names: there.map((one) => one?.title ?? '').join(' · '),
              needs: there.some((one) => one?.needs === true),
            };
          })}
          at={layout.at}
          lifting={lift !== null}
          over={aim !== null && 'page' in aim ? aim.page : null}
          ms={moveMs()}
          onTurn={(to, byKey) => {
            const next = turnTo(layout, to);
            if (next !== layout) onLayout(next);
            // Pressed, the keys go to the page that comes; walked with the arrows, they stay.
            const keys = focusOf(next);
            if (!byKey && keys !== null) requestAnimationFrame(() => latest.current?.keysIn(keys));
          }}
        />
      )}
      {lifted !== undefined &&
        createPortal(
          <div ref={ghost} className="desk-ghost">
            {lifted.lead}
            <span className="ui-label">{lifted.title}</span>
          </div>,
          document.body,
        )}
    </div>
  );
  // One menu for all the heads, aimed at the one it is asked on.
  return (
    <ContextMenu menu={aimed === null ? null : latest.current.items(aimed)}>{grid}</ContextMenu>
  );
}

/** Where it is drawn. Null on a page's mark, which says so itself, and over one that has just gone. */
function landingIn(scene: Scene, aim: Aim, id: string | null): Box | null {
  if ('page' in aim) return scene.layout.pages.length === 0 ? { x: 0, y: 0, ...scene.room } : null;
  const box = scene.shown.has(aim.leaf) ? scene.boxes.get(aim.leaf) : undefined;
  if (box === undefined) return null;
  return landingBox(box, aim.zone, isPhoneLeaf(aim.leaf) ? null : id, scene.room.shapes);
}

function placeGutters(elements: ReadonlyMap<string, HTMLElement>, { gutters }: Scene): void {
  for (const gutter of gutters) {
    const element = elements.get(gutterKey(gutter));
    if (element !== undefined) Object.assign(element.style, boxStyle(gutter));
  }
}

const gutterKey = (gutter: Gutter): string => `${gutter.path.join('.')}-${gutter.at}-${gutter.dir}`;

const boxStyle = ({ x, y, w, h }: Box) => ({
  left: `${x}px`,
  top: `${y}px`,
  width: `${w}px`,
  height: `${h}px`,
});
