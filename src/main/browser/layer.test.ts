import { describe, expect, it, vi } from 'vitest';
import { LAYER_IPC, type LayerModel } from '../../shared/layer';

/**
 * The pointer's layer view over a page never takes the keyboard: it comes and goes while the
 * person types in the composer, so neither its load nor its showing or hiding moves the keys.
 */
interface Made {
  readonly options: Electron.WebContentsViewConstructorOptions;
  readonly handlers: Map<string, (...args: unknown[]) => void>;
  focus: number;
}
const made: Made[] = [];
vi.mock('electron', () => {
  class WebContentsView {
    readonly webContents;
    constructor(options: Electron.WebContentsViewConstructorOptions) {
      const record: Made = { options, handlers: new Map(), focus: 0 };
      made.push(record);
      const listen = (name: string, run: (...args: unknown[]) => void): void => {
        record.handlers.set(name, run);
      };
      this.webContents = {
        ipc: { on: listen },
        on: listen,
        loadURL: () => Promise.resolve(),
        send: () => undefined,
        isDestroyed: () => false,
        close: () => undefined,
        focus: () => {
          record.focus += 1;
        },
      };
    }
    setBackgroundColor(): void {}
    setBorderRadius(): void {}
  }
  return { WebContentsView };
});

const { StageLayer } = await import('./layer');

const model: LayerModel = {
  watching: true,
  pointer: true,
  panel: false,
  folded: false,
  side: 'end',
  name: 'OpenCode',
  color: 'accent',
  state: null,
  unread: 0,
  messages: [],
  words: {
    fold: '',
    unfold: '',
    toStart: '',
    toEnd: '',
    showAll: '',
    showLess: '',
    unread: '',
    conversation: '',
  },
  look: { data: { theme: 'light' }, style: '' },
};

function layer() {
  const tab = { overlay: null as unknown, laid: 0 };
  const page = {
    get overlay() {
      return tab.overlay;
    },
    setOverlay: (view: unknown) => {
      tab.overlay = view;
      tab.laid += 1;
    },
  };
  const focusApp = vi.fn();
  const stage = new StageLayer({
    engine: { find: () => page } as never,
    acts: { onAct: () => () => undefined, lastAct: () => null },
    url: 'app://layer.html',
    send: () => undefined,
    focusApp,
    log: { warn: () => undefined } as never,
  });
  return { stage, tab, focusApp };
}

describe('the pointer’s layer view and the keyboard', () => {
  it('is made so that its load never takes the keyboard', () => {
    made.length = 0;
    const { stage } = layer();
    stage.update('tab-1', model);
    expect(made).toHaveLength(1);
    expect(made[0]?.options.webPreferences?.focusOnNavigation).toBe(false);
    stage.dispose();
  });

  it('comes over the page, goes and comes again without moving the keyboard', () => {
    made.length = 0;
    const { stage, tab, focusApp } = layer();
    stage.update('tab-1', model);
    const view = made[0];
    if (view === undefined) throw new Error('no view was made');
    // Its document is drawn: the view goes over the page.
    view.handlers.get(LAYER_IPC.act)?.({}, { type: 'ready' });
    expect(tab.overlay).not.toBeNull();
    // The agent rests; the seconds after; nobody works on the page any more; it works again.
    stage.update('tab-1', { ...model, pointer: false });
    stage.update(null, null);
    expect(tab.overlay).toBeNull();
    stage.update('tab-1', model);
    expect(tab.overlay).not.toBeNull();
    expect(made).toHaveLength(1);
    expect(view.focus).toBe(0);
    expect(focusApp).not.toHaveBeenCalled();
    stage.dispose();
  });
});
