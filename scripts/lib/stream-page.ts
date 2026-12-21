import type { CDPSession, Page } from '@playwright/test';

/**
 * What `stream-measure.ts` asks of the real thread screen while an answer is written: every
 * frame's time, every moment the answer's text changed on the page, and every moment a batch
 * of item changes arrived from the host. The page side is plain JavaScript in a string (the
 * node programs are compiled without the DOM types). Nothing here looks at the page per frame
 * beyond one timestamp: a probe that reads layout would cost the frames it counts.
 */
const PAGE_SIDE = `(() => {
  if (window.__stream !== undefined) return;
  const state = { run: false, frames: [], text: [], fade: [], long: 0, keys: [], watching: false };
  const scroller = () => document.querySelector('.code-main .th-scroll');
  const inProse = (node) => {
    const element = node.nodeType === 1 ? node : node.parentElement;
    return element !== null && element.closest('.th-prose') !== null;
  };
  let observer = null;
  let shown = 0;
  window.__stream = {
    arrivals: [],
    start() {
      state.run = true;
      state.frames = [];
      state.text = [];
      state.fade = [];
      state.long = 0;
      shown = 0;
      window.__stream.arrivals = [];
      const tick = (now) => {
        if (!state.run) return;
        state.frames.push(now);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const view = scroller();
      if (view !== null) {
        observer = new MutationObserver((records) => {
          let text = false;
          let fade = false;
          for (const record of records) {
            if (record.type === 'attributes') {
              if (!fade && inProse(record.target)) fade = true;
            } else if (!text && inProse(record.target)) text = true;
            if (text && fade) break;
          }
          const now = performance.now();
          if (text) {
            // How much of the answer is on the page: the length of the row being written.
            // A change that shows no more of it (a word that finished coming in) is no text picture.
            const live = view.querySelector('.th-prose[data-live]');
            const had = shown;
            if (live !== null) shown = live.textContent.length;
            if (shown !== had || state.text.length === 0) state.text.push([now, shown]);
            else state.fade.push(now);
          } else if (fade) state.fade.push(now);
        });
        observer.observe(view, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['style'],
        });
      }
      if (!state.watching) {
        state.watching = true;
        new PerformanceObserver((list) => {
          if (state.run) state.long += list.getEntries().length;
        }).observe({ entryTypes: ['longtask'] });
      }
    },
    stop() {
      state.run = false;
      if (observer !== null) observer.disconnect();
      observer = null;
      return {
        frames: state.frames,
        text: state.text,
        fade: state.fade,
        long: state.long,
        arrivals: window.__stream.arrivals,
        keys: state.keys,
        now: performance.now(),
      };
    },
    now: () => performance.now(),
    /**
     * The row that closes the newest turn, by its key ('' while there is none), or 'running'
     * while a turn runs. Rows far above the view are not on the page: counting them says nothing.
     */
    lastTurn() {
      const view = scroller();
      if (view === null) return '';
      if (view.hasAttribute('data-running')) return 'running';
      const ended = view.querySelectorAll('.th-item[data-kind="footer"]');
      return ended.length === 0 ? '' : ended[ended.length - 1].dataset.key;
    },
    live: () => document.querySelector('.code-main .th-prose[data-live]') !== null,
    fromEnd() {
      const view = scroller();
      return view === null ? -1 : Math.round(view.scrollHeight - view.scrollTop - view.clientHeight);
    },
    height: () => (scroller() === null ? 0 : scroller().scrollHeight),
    rows: () => document.querySelectorAll('.code-main .th-item').length,
    toEnd() {
      const view = scroller();
      if (view !== null) view.scrollTop = view.scrollHeight;
    },
    /** What the conversation reads as, for comparing two builds: the text of every row on the page. */
    read() {
      const view = scroller();
      if (view === null) return '';
      return Array.from(view.querySelectorAll('.th-item'))
        .map((row) => row.dataset.kind + ': ' + row.innerText.trim())
        .join('\\n');
    },
    /** From a key going down in the box to the frame that shows it. */
    watchKeys() {
      state.keys = [];
      const field = document.querySelector('.code-main [role="textbox"]');
      if (field === null || field.__watched === true) return;
      field.__watched = true;
      field.addEventListener(
        'keydown',
        (event) => {
          if (event.key.length !== 1) return;
          const pressed = performance.now();
          const was = field.textContent;
          let tries = 0;
          const wait = () => {
            if (field.textContent !== was) {
              requestAnimationFrame((now) => state.keys.push(now - pressed));
            } else if (tries++ < 120) requestAnimationFrame(wait);
          };
          wait();
        },
        true,
      );
    },
  };
})()`;

export async function installStreamProbe(page: Page): Promise<void> {
  await page.evaluate(PAGE_SIDE);
}

export function probe<T = void>(page: Page, name: string, ...args: readonly unknown[]): Promise<T> {
  const list = args.map((value) => JSON.stringify(value)).join(', ');
  return page.evaluate(`window.__stream.${name}(${list})`) as Promise<T>;
}

/** One batch of item changes as it reached the window. */
export interface Arrival {
  /** `performance.now()` of the page when it came. */
  readonly t: number;
  /** The same moment on the machine's clock, the one the host stamps a new item with. */
  readonly wall: number;
  readonly thread: string;
  /** Every change of the batch: an added or replaced item's whole text, or the appended piece. */
  readonly ops: readonly {
    readonly op: string;
    readonly id: string;
    readonly kind: string;
    readonly text: string;
    /** A new item: when the host made it. */
    readonly at?: number;
  }[];
}

/**
 * Stamps every batch of item changes the host sends, on the page's own ports: the window's
 * transport is not reachable from the page, but its ports are objects of the page, so the
 * debugger finds them and a listener is added beside the app's own.
 */
export async function watchArrivals(cdp: CDPSession): Promise<number> {
  const proto = await cdp.send('Runtime.evaluate', { expression: 'MessagePort.prototype' });
  const prototypeObjectId = proto.result.objectId;
  if (prototypeObjectId === undefined) return 0;
  const { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId });
  if (objects.objectId === undefined) return 0;
  const hooked = await cdp.send('Runtime.callFunctionOn', {
    objectId: objects.objectId,
    returnByValue: true,
    functionDeclaration: `function () {
      let count = 0;
      for (const port of this) {
        if (port.__watched === true) continue;
        port.__watched = true;
        count++;
        port.addEventListener('message', (event) => {
          const data = event.data;
          if (data === null || typeof data !== 'object') return;
          if (data.kind !== 'event' || data.topic !== 'sessions.itemsChanged') return;
          const payload = data.payload;
          const ops = [];
          for (const op of payload.ops) {
            if (op.op === 'append') ops.push({ op: 'append', id: op.id, kind: '', text: op.text });
            else {
              const item = op.item;
              ops.push({
                op: op.op,
                id: item.id,
                kind: item.kind,
                text: item.kind === 'text' || item.kind === 'reasoning' ? item.text : '',
                at: op.op === 'add' ? item.at : undefined,
              });
            }
          }
          window.__stream.arrivals.push({
            t: performance.now(),
            wall: Date.now(),
            thread: payload.threadId,
            ops,
          });
        });
      }
      return count;
    }`,
  });
  return Number(hooked.result.value ?? 0);
}
