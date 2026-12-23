import { createStore, type Store } from '../../../lib/store';
import { MOTION } from '../../../styles/motion';
import { scaleIn } from './fit';
import type { Box } from './model';
import { HEAD, type PhoneShapes } from './room';
import type { Step } from './scene';
import { cornerOf, cutTo } from './shapes';

/**
 * Carries the places of the grid from one screen to the next, outside React: a place that moves
 * is laid out once, at its largest, and the browser moves it and cuts it to its size on its own
 * thread. So a page full of programs that write never makes a movement wait.
 *
 * What is inside a place keeps the size it had until the movement is over and then takes the new
 * one, once, one place a frame: a terminal that changes size works its lines out again, and six
 * of them in one frame would be felt. A phone is the other way round: it is laid out in its new
 * size at once and drawn from the old one to it on the same clock, so it fills its place all along.
 */

export { HEAD };

/** What is sized by hand, or by the window, counts as settled once it has stood still this long. */
const REST_MS = 110;
/** A movement that is due is looked at this often: one whose clock stands still (put away) is over. */
const LATE_MS = 120;

export interface Look {
  /** It is on screen, or on its way out of it. */
  readonly shown: boolean;
  /** Its size is not changing. */
  readonly settled: boolean;
}

/** The elements of one place that the movement works on. */
export interface Parts {
  readonly pane: HTMLElement;
  readonly head: HTMLElement;
  /** The end of the head, which follows the right edge. */
  readonly end: HTMLElement;
  readonly body: HTMLElement;
  /** The line around it; while it changes size, the top and the left of it… */
  readonly edge: HTMLElement;
  /** …and the right and the bottom, which follow the corner that moves. */
  readonly corner: HTMLElement;
}

interface Place {
  parts: Parts | null;
  readonly look: Store<Look>;
  /** Where the movement under way began, and where it ends; at rest both are where it stands. */
  from: Box;
  to: Box;
  /** Where it is left when it ends off the screen. */
  away: Box | null;
  on: boolean;
  /** The size its body was given last. */
  fitted: { readonly w: number; readonly h: number } | null;
  motion: Animation[];
}

const HIDDEN: Look = { shown: false, settled: true };
const NOWHERE: Box = { x: 0, y: 0, w: 0, h: 0 };

const at = (box: Box): string => `translate(${box.x}px, ${box.y}px)`;
const between = (from: Box, to: Box, share: number): Box => ({
  x: from.x + (to.x - from.x) * share,
  y: from.y + (to.y - from.y) * share,
  w: from.w + (to.w - from.w) * share,
  h: from.h + (to.h - from.h) * share,
});
const sameSize = (a: Pick<Box, 'w' | 'h'>, b: Pick<Box, 'w' | 'h'>): boolean =>
  a.w === b.w && a.h === b.h;
const sameBox = (a: Box, b: Box): boolean => a.x === b.x && a.y === b.y && sameSize(a, b);

export interface Travel {
  /** How long the movement takes; 0 is at once. */
  readonly ms: number;
  readonly easing: string;
  /** How far the grid itself moved on the window as this began: the places start where they were. */
  readonly shift?: { readonly x: number; readonly y: number };
  /** Sized as it is dragged: the bodies wait until it stands still. */
  readonly live?: boolean;
}

export class Mover {
  readonly #places = new Map<string, Place>();
  /** Places whose body waits for its turn to show or to take its size. */
  #due: string[] = [];
  #frame = 0;
  #breath = false;
  #rest: ReturnType<typeof setTimeout> | undefined;
  #late: ReturnType<typeof setTimeout> | undefined;
  /** The one with the keys goes first. */
  keys: string | null = null;
  /** The places that are phones, and their shapes. */
  shapes: PhoneShapes = new Map();
  /** Places with a page in them that another one goes over in the movement to come. */
  passed: ReadonlySet<string> = new Set();
  /** Told when everything stands where it goes. */
  onRest: (() => void) | null = null;

  #place(id: string): Place {
    let place = this.#places.get(id);
    if (place === undefined) {
      place = {
        parts: null,
        look: createStore(HIDDEN),
        from: NOWHERE,
        to: NOWHERE,
        away: null,
        on: false,
        fitted: null,
        motion: [],
      };
      this.#places.set(id, place);
    }
    return place;
  }

  look(id: string): Store<Look> {
    return this.#place(id).look;
  }

  attach(id: string, parts: Parts): () => void {
    const place = this.#place(id);
    place.parts = parts;
    place.fitted = null;
    return () => {
      if (place.parts !== parts) return;
      stop(place);
      place.parts = null;
      place.on = false;
    };
  }

  /** Whether anything is on its way. */
  get moving(): boolean {
    for (const place of this.#places.values()) if (place.motion.length > 0) return true;
    return false;
  }

  /** Where a place is drawn right now, in the middle of a movement too. */
  poseOf(id: string): Box | null {
    const place = this.#places.get(id);
    return place === undefined || !place.on ? null : pose(place);
  }

  /** Takes every place to its step's end; one that has no step is gone. */
  go(steps: ReadonlyMap<string, Step>, travel: Travel): void {
    for (const [id, place] of this.#places) {
      if (steps.has(id)) continue;
      stop(place);
      this.#places.delete(id);
    }
    const shift = travel.shift ?? { x: 0, y: 0 };
    let moves = false;
    for (const [id, step] of steps) {
      const place = this.#place(id);
      if (place.parts === null) continue;
      if (this.#step(id, place, step, travel, shift)) moves = true;
    }
    clearTimeout(this.#late);
    if (moves) this.#late = setTimeout(() => this.#overdue(-1), travel.ms + LATE_MS);
    this.#wait(travel.live === true);
    if (!moves) this.onRest?.();
  }

  /** True when it moves, rather than being there at once. */
  #step(
    id: string,
    place: Place,
    step: Step,
    travel: Travel,
    shift: { readonly x: number; readonly y: number },
  ): boolean {
    const parts = place.parts as Parts;
    const showing = place.on;
    const now = pose(place);
    const start = showing
      ? { ...now, x: now.x + shift.x, y: now.y + shift.y }
      : (step.enter ?? step.to);
    stop(place);
    // Off the screen before and after: it is put in its place, and nobody sees it.
    if (!showing && step.away !== null) {
      this.#park(place, step.away);
      return false;
    }
    if (travel.ms === 0 && step.away !== null) {
      this.#park(place, step.away);
      return false;
    }
    place.away = step.away;
    place.from = start;
    place.to = step.to;
    place.on = true;
    delete parts.pane.dataset.away;
    if (place.fitted === null || (!showing && !sameSize(place.fitted, step.to))) {
      this.#fit(place, step.to);
    }
    // One that is being covered stands still, and goes when it is.
    const moves =
      travel.ms > 0 &&
      (step.away !== null || !sameBox(start, step.to) || (showing && this.passed.has(id)));
    if (moves) this.#run(id, place, step.level, travel);
    else {
      stand(place, step.to);
      if (this.shapes.has(id)) this.#fit(place, step.to);
    }
    if (step.born && travel.ms > 0) fadeIn(parts);
    const settled = sameSize(place.fitted ?? step.to, step.to);
    const look = place.look.get();
    if (look.shown && look.settled !== settled) place.look.set({ shown: true, settled });
    if (!look.shown || !settled) this.#ask(id);
    return moves;
  }

  #run(id: string, place: Place, level: 0 | 1 | 2, { ms, easing }: Travel): void {
    const { pane, head, end, corner } = place.parts as Parts;
    const { from, to } = place;
    const timing: KeyframeAnimationOptions = { duration: ms, easing, fill: 'forwards' };
    pane.style.zIndex = level === 0 ? '' : String(level);
    pane.dataset.moving = '';
    pane.style.transform = at(to);
    if (sameSize(from, to)) {
      size(pane, to.w, to.h);
      place.motion = [pane.animate([{ transform: at(from) }, { transform: at(to) }], timing)];
    } else {
      // Laid out as large as it gets, and shown through a cut that goes from one size to the other.
      const most = {
        w: Math.ceil(Math.max(from.w, to.w)),
        h: Math.ceil(Math.max(from.h, to.h)),
      };
      const radius = cornerOf();
      size(pane, most.w, most.h);
      pane.dataset.cut = '';
      place.motion = [
        pane.animate(
          [
            { transform: at(from), clipPath: cutTo(most, from, radius) },
            { transform: at(to), clipPath: cutTo(most, to, radius) },
          ],
          timing,
        ),
        corner.animate(
          [
            { transform: `translate(${from.w - most.w}px, ${from.h - most.h}px)` },
            { transform: `translate(${to.w - most.w}px, ${to.h - most.h}px)` },
          ],
          timing,
        ),
      ];
      if (from.w !== to.w) {
        place.motion.push(
          end.animate(
            [{ transform: `translateX(${from.w - to.w}px)` }, { transform: 'translateX(0px)' }],
            timing,
          ),
        );
      }
    }
    const shape = this.shapes.get(id);
    if (shape !== undefined && !sameSize(from, to)) {
      this.#fit(place, to);
      const { body } = place.parts as Parts;
      const by = scaleIn(shape, from) / scaleIn(shape, to);
      const x = (from.w - by * to.w) / 2;
      const y = (from.h - HEAD - by * (to.h - HEAD)) / 2;
      place.motion.push(
        body.animate(
          [
            { transform: `translate(${x}px, ${y}px) scale(${by})` },
            { transform: 'translate(0px, 0px) scale(1)' },
          ],
          timing,
        ),
      );
    }
    head.style.width = `${to.w}px`;
    const [clock] = place.motion;
    if (clock !== undefined) clock.onfinish = () => this.#arrived(id, place);
  }

  /** A movement is over: the place is laid out as it stands now. */
  #arrived(id: string, place: Place): void {
    stop(place);
    if (place.away !== null) this.#park(place, place.away);
    else {
      stand(place, place.to);
      if (!place.look.get().settled) this.#ask(id);
    }
    if (!this.moving) {
      clearTimeout(this.#late);
      this.#wait(false);
      this.onRest?.();
    }
  }

  /** Off the screen: nothing of it is drawn. Its body has its size for when it is back. */
  #park(place: Place, box: Box): void {
    const { pane } = place.parts as Parts;
    place.on = false;
    place.away = null;
    pane.dataset.away = '';
    stand(place, box);
    this.#fit(place, box);
    const look = place.look.get();
    if (look.shown || !look.settled) place.look.set(HIDDEN);
  }

  #fit(place: Place, box: Pick<Box, 'w' | 'h'>): void {
    const { body } = place.parts as Parts;
    if (place.fitted !== null && sameSize(place.fitted, box)) return;
    place.fitted = { w: box.w, h: box.h };
    size(body, box.w, Math.max(0, box.h - HEAD));
  }

  // ------------------------------------------------------------- the bodies

  #ask(id: string): void {
    if (!this.#due.includes(id)) this.#due.push(id);
  }

  /** Begins to show and to settle what waits: now, or once a hand that sizes has stood still. */
  #wait(live: boolean): void {
    clearTimeout(this.#rest);
    if (this.#due.length === 0) return;
    if (live) {
      cancelAnimationFrame(this.#frame);
      this.#frame = 0;
      this.#rest = setTimeout(() => this.#wait(false), REST_MS);
    } else if (this.#frame === 0) this.#frame = requestAnimationFrame(this.#next);
  }

  /** One body every other frame: the one between is for the graphics card, which had the work too. */
  readonly #next = (): void => {
    this.#frame = 0;
    this.#breath = !this.#breath;
    if (this.#breath) {
      this.#frame = requestAnimationFrame(this.#next);
      return;
    }
    const first = this.#due.indexOf(this.keys ?? '');
    if (first > 0) this.#due.unshift(...this.#due.splice(first, 1));
    for (let id = this.#due.shift(); id !== undefined; id = this.#due.shift()) {
      const place = this.#places.get(id);
      if (place?.parts == null || !place.on) continue;
      const look = place.look.get();
      const still = place.motion.length === 0 || sameSize(place.from, place.to);
      if (!still) {
        // It comes back when it has arrived.
        if (look.shown) continue;
        place.look.set({ shown: true, settled: false });
        break;
      }
      if (look.shown && look.settled && sameSize(place.fitted ?? NOWHERE, place.to)) continue;
      this.#fit(place, place.to);
      place.look.set({ shown: true, settled: true });
      break;
    }
    if (this.#due.length > 0) this.#frame = requestAnimationFrame(this.#next);
  };

  /** Ends a movement nobody will tell the end of. One that is only slow goes on. */
  #overdue(seen: number): void {
    let clock = -1;
    for (const { motion } of this.#places.values()) {
      const time = motion[0]?.currentTime;
      if (typeof time === 'number') clock = Math.max(clock, time);
    }
    if (clock === seen) this.finish();
    else this.#late = setTimeout(() => this.#overdue(clock), LATE_MS);
  }

  /** Ends every movement where it goes. */
  finish(): void {
    for (const [id, place] of this.#places) {
      if (place.motion.length > 0) this.#arrived(id, place);
    }
  }

  dispose(): void {
    clearTimeout(this.#rest);
    clearTimeout(this.#late);
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#due = [];
    for (const place of this.#places.values()) stop(place);
  }
}

/** Where a place is drawn now. */
function pose(place: Place): Box {
  const share = place.motion[0]?.effect?.getComputedTiming().progress;
  return share == null || place.motion.length === 0
    ? place.to
    : between(place.from, place.to, share);
}

function size(element: HTMLElement, w: number, h: number): void {
  element.style.width = `${w}px`;
  element.style.height = `${h}px`;
}

/** What is in a new place comes in; the place itself is there from the first frame. */
function fadeIn({ head, body }: Parts): void {
  for (const element of [head, body]) {
    element.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: MOTION.placeIn,
      easing: 'ease-out',
    });
  }
}

/** Laid out at rest in its box. */
function stand(place: Place, box: Box): void {
  const { pane, head } = place.parts as Parts;
  place.from = box;
  place.to = box;
  size(pane, box.w, box.h);
  pane.style.transform = at(box);
  head.style.width = `${box.w}px`;
}

/** Takes a movement away, and what it had put on the elements. */
function stop(place: Place): void {
  if (place.motion.length === 0) return;
  const motion = place.motion;
  place.motion = [];
  for (const animation of motion) {
    animation.onfinish = null;
    animation.cancel();
  }
  if (place.parts === null) return;
  const { pane } = place.parts;
  pane.style.zIndex = '';
  delete pane.dataset.moving;
  delete pane.dataset.cut;
}
