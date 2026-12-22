import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MainToViews } from '../../shared/browser';
import { STILL_MS, ViewsPort } from './views-port';

vi.mock('electron', () => ({ WebContentsView: class {} }));

/**
 * The still-image swap under the app's own surfaces: the live page gives way once its still is
 * painted, and never stays over the app's surface when the still fails, hangs or is never painted.
 */
function setup(capture: () => Promise<unknown>) {
  const sent: MainToViews[] = [];
  let receive: (event: { data: unknown }) => void = () => undefined;
  const port = {
    on: (name: string, run: (event: { data: unknown }) => void) => {
      if (name === 'message') receive = run;
    },
    start: () => undefined,
    postMessage: (message: MainToViews) => sent.push(message),
    close: () => undefined,
  };
  const live: boolean[] = [];
  const tab = {
    setRadius: () => undefined,
    setReadOnly: () => undefined,
    focus: () => undefined,
    capture,
    setLiveVisible: (visible: boolean) => live.push(visible),
  };
  let tell: (event: { type: string; tabId: string }) => void = () => undefined;
  const engine = {
    find: (id: string) => (id === 'page' ? tab : undefined),
    place: () => undefined,
    listen: (listener: typeof tell) => {
      tell = listener;
      return () => {
        tell = () => undefined;
      };
    },
  };
  const log = { debug: () => undefined, info: () => undefined, warn: () => undefined };
  const logger = { ...log, child: () => logger };
  const previews = { stopAll: () => undefined, onAct: () => () => undefined };
  const views = new ViewsPort(port as never, engine as never, previews as never, logger as never, {
    layerUrl: 'about:blank',
    focus: () => undefined,
  });
  const place = (covered: boolean) =>
    receive({
      data: {
        type: 'place',
        tabId: 'page',
        rect: { x: 1369, y: 191, width: 365, height: 793 },
        covered,
      },
    });
  const shown = (token: number) => receive({ data: { type: 'stillShown', tabId: 'page', token } });
  const focused = (tabId: string) => tell({ type: 'focused', tabId });
  return { views, sent, live, place, shown, focused };
}

const image = { toJPEG: () => Buffer.from('still') };

describe('the keyboard in a page', () => {
  it('is told to the window for a page on screen, and for no other', () => {
    const { sent, place, focused } = setup(() => Promise.resolve(image));
    focused('page');
    expect(sent).toEqual([]);
    place(false);
    focused('page');
    focused('another');
    expect(sent.filter((m) => m.type === 'focused')).toEqual([{ type: 'focused', tabId: 'page' }]);
  });
});

describe('the still under a surface of the app', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('hides the live page once its still is painted, and shows it again when uncovered', async () => {
    const { sent, live, place, shown } = setup(() => Promise.resolve(image));
    place(true);
    await vi.advanceTimersByTimeAsync(0);
    const still = sent.find((m) => m.type === 'still');
    expect(still).toMatchObject({ type: 'still', tabId: 'page', token: 1 });
    expect(live).toEqual([]);
    shown(1);
    expect(live).toEqual([false]);
    // Given way once: the deadline has nothing left to do.
    await vi.advanceTimersByTimeAsync(STILL_MS * 2);
    expect(live).toEqual([false]);
    place(false);
    expect(live).toEqual([false, true]);
    expect(sent.at(-1)).toMatchObject({ type: 'still', token: 2, dataUrl: null });
  });

  it('gives way at once when the picture cannot be taken', async () => {
    const { sent, live, place } = setup(() => Promise.resolve(null));
    place(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(live).toEqual([false]);
    expect(sent.some((m) => m.type === 'still')).toBe(false);
  });

  it('gives way by the deadline when the picture never comes or is never painted', async () => {
    const hung = setup(() => new Promise(() => undefined));
    hung.place(true);
    await vi.advanceTimersByTimeAsync(STILL_MS - 1);
    expect(hung.live).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(hung.live).toEqual([false]);

    const unpainted = setup(() => Promise.resolve(image));
    unpainted.place(true);
    await vi.advanceTimersByTimeAsync(STILL_MS);
    expect(unpainted.live).toEqual([false]);
  });

  it('keeps the live page when the surface went before the deadline', async () => {
    const { live, place, shown } = setup(() => new Promise(() => undefined));
    place(true);
    await vi.advanceTimersByTimeAsync(100);
    place(false);
    await vi.advanceTimersByTimeAsync(STILL_MS * 2);
    // A late word about the first cover does not hide the page either.
    shown(1);
    expect(live).toEqual([true]);
  });
});
