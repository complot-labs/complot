import type { Page } from '@playwright/test';

/**
 * What the scripts that drive the thread gallery ask of the page: where the
 * view is, which row is being read, how long frames take. The page side is
 * plain JavaScript in a string, because the node programs are compiled without
 * the DOM types; `ask` is the typed way in.
 */
const PAGE_SIDE = `(() => {
  const view = () => document.querySelector('.th-scroll');
  const rows = () => Array.from(view().querySelectorAll('.th-item'));
  const edge = () => view().getBoundingClientRect().top;
  const frames = { run: false, deltas: [], long: 0, watching: false };
  const typing = { latencies: [], field: null };

  window.__thread = {
    /** Pixels between the bottom of the view and the bottom of the thread. */
    fromEnd() {
      const v = view();
      return Math.round(v.scrollHeight - v.scrollTop - v.clientHeight);
    },
    height: () => view().scrollHeight,
    top: () => view().scrollTop,
    /** How far the thread can scroll. */
    travel: () => view().scrollHeight - view().clientHeight,
    mounted: () => rows().length,
    setTop(top) {
      view().scrollTop = top;
    },
    /** Scrolls to a fraction of the thread's length. */
    setPart(part) {
      const v = view();
      v.scrollTop = (v.scrollHeight - v.clientHeight) * part;
    },
    /** The first row that reaches into the view, and where it sits in it. */
    topRow() {
      const at = edge();
      for (const row of rows()) {
        const box = row.getBoundingClientRect();
        if (box.bottom > at + 1) return { key: row.dataset.key || '', offset: box.top - at };
      }
      return { key: '', offset: 0 };
    },
    /** Where a row sits in the view, or null when it is not on the page. */
    offsetOf(key) {
      const at = edge();
      for (const row of rows()) {
        if (row.dataset.key === key) return row.getBoundingClientRect().top - at;
      }
      return null;
    },
    /** Selects the first paragraph of the first answer; returns the selected text. */
    selectFirstParagraph() {
      const first = document.querySelector('.th-item[data-kind="text"] .th-prose p');
      if (first === null) return '';
      const range = document.createRange();
      range.selectNodeContents(first);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    },
    selection: () => document.getSelection().toString(),
    clearSelection() {
      document.getSelection().removeAllRanges();
    },
    hasFooter: () => document.querySelector('[data-kind="footer"]') !== null,
    /** Resolves when the turn on the page has ended. Looks four times a second: waiting costs the page nothing. */
    turnEnds() {
      return new Promise((resolve) => {
        const look = () => {
          if (document.querySelector('[data-kind="footer"]') !== null) resolve(true);
          else setTimeout(look, 250);
        };
        look();
      });
    },
    /** An extra style rule, through the style sheet's own interface (the page allows no inline styles). */
    adoptCss(rule) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(rule);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    },

    // Frames: the time between requestAnimationFrame callbacks follows the display.
    startFrames() {
      frames.run = true;
      frames.deltas = [];
      frames.long = 0;
      let last = 0;
      const tick = (now) => {
        if (!frames.run) return;
        if (last !== 0) frames.deltas.push(now - last);
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      if (!frames.watching) {
        frames.watching = true;
        new PerformanceObserver((list) => {
          if (frames.run) frames.long += list.getEntries().length;
        }).observe({ entryTypes: ['longtask'] });
      }
    },
    stopFrames() {
      frames.run = false;
      return { deltas: frames.deltas, long: frames.long };
    },
    /** Sweeps the whole thread to the top and back in the given time, the way a scrollbar is dragged. */
    sweep(ms) {
      const v = view();
      const total = v.scrollHeight - v.clientHeight;
      const start = performance.now();
      return new Promise((resolve) => {
        const tick = (now) => {
          const part = (now - start) / ms;
          if (part >= 1) {
            resolve(total);
            return;
          }
          v.scrollTop = total * (part < 0.5 ? 1 - part * 2 : (part - 0.5) * 2);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },

    // Typing: from the key going down to the frame that shows the character.
    watchTyping(selector) {
      const field = document.querySelector(selector);
      typing.latencies = [];
      if (field === null || typing.field === field) return;
      typing.field = field;
      field.addEventListener('keydown', (event) => {
        if (event.key.length !== 1) return;
        const pressed = event.timeStamp;
        const was = field.value;
        const wait = () => {
          if (field.value !== was) {
            requestAnimationFrame((now) => typing.latencies.push(now - pressed));
          } else {
            requestAnimationFrame(wait);
          }
        };
        wait();
      });
    },
    typingLatencies: () => typing.latencies,
  };
})()`;

/** Puts the helpers on the page. Once per launch: moving between gallery pages keeps them. */
export async function installThreadProbe(page: Page): Promise<void> {
  await page.evaluate(PAGE_SIDE);
}

/** Calls a helper: `ask<number>(page, 'fromEnd')`, `ask(page, 'setPart', 0.3)`. */
export function ask<T = void>(page: Page, name: string, ...args: readonly unknown[]): Promise<T> {
  const list = args.map((value) => JSON.stringify(value)).join(', ');
  return page.evaluate(`window.__thread.${name}(${list})`) as Promise<T>;
}

export interface RowPlace {
  readonly key: string;
  readonly offset: number;
}
