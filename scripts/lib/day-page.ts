import type { Page } from '@playwright/test';

/**
 * The page side of `day-measure.ts`: one press at a time, it stamps the press, every frame,
 * every change of the document and the moment something asked for is there. It never reads
 * layout or styles: a probe that did would make the frames it counts.
 */

/** What says that the screen asked for is there. */
export interface Watched {
  readonly selector: string;
  /** Met when nothing matches any more. */
  readonly gone?: boolean;
  /** The window's title starts with this too (the conversation whose header it is). */
  readonly title?: string;
  /** Met when the last match is another element than before the press (a row more). */
  readonly more?: boolean;
}

export interface LongFrame {
  readonly at: number;
  readonly ms: number;
  readonly script: number;
  readonly layout: number;
  /** Style and layout a script asked for in the middle of its work. */
  readonly forced: number;
  readonly who: string;
}

/** One press and what followed, in the page's own clock. */
export interface Seen {
  readonly pressed: number;
  /** The end of the first frame that drew a change. */
  readonly first: number;
  /** The end of the frame that drew what was asked for. */
  readonly shown: number;
  /** The end of the last frame that drew a change (loops and what works by itself left out). */
  readonly still: number;
  readonly until: number;
  /** From the input to the next picture presented, as the browser says it. */
  readonly toPicture: number;
  readonly frames: readonly number[];
  readonly long: readonly LongFrame[];
  /** What changed last, for reading a late `still`. */
  readonly last: string;
}

export interface DayProbe {
  arm(until: Watched): void;
  done(rest: number): boolean;
  read(): Seen;
  keysOn(): void;
  keysOff(): number[];
}

declare global {
  interface Window {
    __day: DayProbe;
  }
}

export const sorted = (list: readonly number[]): number[] => [...list].sort((a, b) => a - b);
export const at = (list: readonly number[], part: number): number =>
  list[Math.min(list.length - 1, Math.floor(list.length * part))] ?? 0;

const PAGE_SIDE = `(() => {
  if (window.__day !== undefined) return;
  // What changes by itself, whatever the person does: small loops, clocks, whoever works.
  const OWN = '.ui-spinner, canvas, .ag-row, .ag-face, [data-face], .th-status, .chief-presence, [data-loop], time';
  const MODIFIERS = new Set(['Control', 'Shift', 'Alt', 'Meta']);
  let s = null;
  const own = (node) => {
    const element = node.nodeType === 1 ? node : node.parentElement;
    return element === null || element.closest(OWN) !== null;
  };
  const name = (node) => {
    const element = node.nodeType === 1 ? node : node.parentElement;
    if (element === null) return '';
    return element.tagName.toLowerCase() + '.' + String(element.getAttribute('class') ?? '').split(' ').slice(0, 2).join('.');
  };
  const met = (until, before) => {
    const found = document.querySelectorAll(until.selector);
    if (until.gone === true) return found.length === 0;
    if (found.length === 0) return false;
    if (until.title !== undefined && !document.title.startsWith(until.title)) return false;
    if (until.more === true) return found[found.length - 1] !== before;
    return true;
  };
  const channel = new MessageChannel();
  const waiting = [];
  channel.port1.onmessage = () => {
    const now = performance.now();
    for (const run of waiting.splice(0)) run(now);
  };
  // Runs once the frame now being made has been drawn by the page.
  const afterFrame = (run) => {
    waiting.push(run);
    if (waiting.length === 1) channel.port2.postMessage(0);
  };
  const changed = (what) => {
    if (s === null || s.pressed === 0) return;
    s.last = what;
    if (!s.dirty) s.dirty = true;
  };
  const tick = (now) => {
    if (s === null || !s.on) return;
    s.frames.push(now);
    requestAnimationFrame(tick);
    const mine = s;
    if (mine.pressed === 0) return;
    const dirty = mine.dirty;
    mine.dirty = false;
    const here = mine.shown === 0 && met(mine.until, mine.before);
    if (dirty || here) afterFrame((end) => {
      if (mine.first === 0) mine.first = end;
      if (here && mine.shown === 0) mine.shown = end;
      if (dirty) mine.still = end;
    });
  };
  new MutationObserver((records) => {
    if (s === null || !s.on || s.pressed === 0) return;
    for (const record of records) {
      if (record.type === 'attributes' && record.target === document.documentElement) continue;
      if (own(record.target)) continue;
      changed(record.type + ' ' + (record.attributeName ?? '') + ' ' + name(record.target));
      return;
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const pressed = (event) => {
    if (s === null || s.pressed !== 0 || !event.isTrusted) return;
    if (event.type === 'keydown' && MODIFIERS.has(event.key)) return;
    s.pressed = event.timeStamp;
  };
  window.addEventListener('pointerdown', pressed, { capture: true });
  window.addEventListener('keydown', pressed, { capture: true });
  for (const type of ['animationend', 'transitionend'])
    document.addEventListener(type, (event) => {
      if (event.target instanceof Element && !own(event.target)) changed(type + ' ' + name(event.target));
    }, { capture: true });
  const events = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) events.push([entry.startTime, entry.duration]);
  }).observe({ type: 'event', durationThreshold: 16 });
  const longs = [];
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const end = entry.startTime + entry.duration;
      const scripts = [...entry.scripts];
      const who = scripts.sort((a, b) => b.duration - a.duration)[0];
      longs.push({
        at: entry.startTime,
        ms: entry.duration,
        script: scripts.reduce((sum, script) => sum + script.duration, 0),
        layout: entry.styleAndLayoutStart === 0 ? 0 : end - entry.styleAndLayoutStart,
        forced: scripts.reduce((sum, script) => sum + script.forcedStyleAndLayoutDuration, 0),
        who: who === undefined ? '' : (who.invoker + ' ' + who.sourceFunctionName).slice(0, 80),
      });
    }
  }).observe({ type: 'long-animation-frame' });
  const keys = [];
  let keysAt = false;
  window.addEventListener('keydown', (event) => {
    if (!keysAt) return;
    const down = event.timeStamp;
    requestAnimationFrame(() => afterFrame((end) => keys.push(end - down)));
  }, { capture: true });
  window.__day = {
    arm(until) {
      if (s !== null) s.on = false;
      events.length = 0;
      longs.length = 0;
      const all = document.querySelectorAll(until.selector);
      s = {
        on: true, until, before: all[all.length - 1], pressed: 0, first: 0, shown: 0, still: 0,
        dirty: false, last: '', frames: [],
      };
      requestAnimationFrame(tick);
    },
    done(rest) {
      return s !== null && s.shown !== 0 && performance.now() - s.shown >= rest;
    },
    read() {
      const mine = s;
      mine.on = false;
      const until = performance.now();
      const near = events.filter(([start]) => start >= mine.pressed - 1 && start <= mine.pressed + 120);
      return {
        pressed: mine.pressed,
        first: mine.first,
        shown: mine.shown,
        still: mine.still,
        until,
        toPicture: near.reduce((most, [, duration]) => Math.max(most, duration), 0),
        frames: mine.frames,
        long: longs.filter((frame) => frame.at + frame.ms >= mine.pressed && frame.at <= until),
        last: mine.last,
      };
    },
    keysOn() {
      keys.length = 0;
      keysAt = true;
    },
    keysOff() {
      keysAt = false;
      return [...keys];
    },
  };
})()`;

export async function installDayProbe(page: Page): Promise<void> {
  await page.evaluate(PAGE_SIDE);
}
