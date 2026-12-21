import { describe, expect, it, vi } from 'vitest';
import type { KeptTab } from '../../shared/browser';

/**
 * The tabs kept from before a quit come back in main asleep: no page view is made and no
 * profile's storage is opened at launch; each one's history, title and place are there for the
 * first time it is shown or used. Quitting closes the pages without telling the host they were
 * closed (it would forget them).
 */
const made = { views: 0, storages: 0 };
vi.mock('electron', () => {
  class View {
    readonly children: unknown[] = [];
  }
  class WebContentsView {
    constructor() {
      made.views += 1;
    }
  }
  // No window is made for a page kept asleep: only the list of windows is asked for.
  const BaseWindow = { getAllWindows: (): unknown[] => [] };
  return {
    app: { getName: () => 'Complot', getAppMetrics: () => [] },
    session: {
      defaultSession: { getUserAgent: () => 'Mozilla/5.0 Chrome/140 Electron/45 Complot/0' },
      fromPartition: () => {
        made.storages += 1;
        return {};
      },
    },
    net: {},
    nativeImage: {},
    View,
    WebContentsView,
    BaseWindow,
  };
});
vi.mock('../security', () => ({ keepOwnNavigationRules: () => undefined }));

const { BrowserEngine } = await import('./engine');

const log = {
  child: () => log,
  debug() {},
  info() {},
  warn() {},
  error() {},
} as never;

const kept = (id: string, createdAt: number, front: boolean, ...urls: string[]): KeptTab => ({
  id,
  profile: 'agent:scout',
  openedBy: 'agent',
  openerId: null,
  createdAt,
  title: `Title ${id}`,
  favicon: null,
  entries: urls.map((url) => ({ url, title: url })),
  index: urls.length - 1,
  front,
});

function engine() {
  const emit = vi.fn();
  const browser = new BrowserEngine({
    dataDir: 'C:/nowhere',
    log,
    window: () => undefined,
    sleepAfterMinutes: () => 0,
    emit,
  });
  return { browser, emit };
}

describe('tabs kept from before a quit', () => {
  it('come back asleep in their order, the page in front where it was, nothing made', () => {
    const { browser } = engine();
    const back = browser.restore([
      kept('later', 20, false, 'https://shop.example/', 'https://shop.example/cart'),
      kept('first', 10, true, 'https://docs.example/'),
    ]);
    expect(back.map((tab) => tab.id)).toEqual(['first', 'later']);
    expect(back[1]).toMatchObject({
      asleep: true,
      url: 'https://shop.example/cart',
      title: 'Title later',
      canGoBack: true,
      canGoForward: false,
      createdAt: 20,
    });
    expect(browser.currentOf('agent:scout')?.id).toBe('first');
    expect(made).toEqual({ views: 0, storages: 0 });
    // What is kept of them again is what came back.
    expect(browser.kept(['later'])).toEqual([
      expect.objectContaining({
        id: 'later',
        entries: [
          { url: 'https://shop.example/', title: 'https://shop.example/' },
          { url: 'https://shop.example/cart', title: 'https://shop.example/cart' },
        ],
        index: 1,
      }),
    ]);
    browser.stop();
  });

  it('leave out what may not come back: another profile, a page that is not on the web, one open', () => {
    const { browser } = engine();
    browser.restore([kept('open', 1, false, 'https://docs.example/')]);
    const back = browser.restore([
      kept('open', 1, false, 'https://docs.example/'),
      { ...kept('mine', 2, false, 'https://docs.example/'), profile: 'person' },
      kept('file', 3, false, 'file:///C:/notes.txt'),
      kept('bad id!', 4, false, 'https://docs.example/'),
      {
        ...kept('back', 5, false, 'file:///C:/notes.txt', 'https://docs.example/'),
      },
    ]);
    expect(back.map((tab) => tab.id)).toEqual(['back']);
    expect(back[0]).toMatchObject({ url: 'https://docs.example/', canGoBack: false });
    browser.stop();
  });

  it('are not reported closed to the host when the app quits', () => {
    const { browser, emit } = engine();
    browser.restore([kept('first', 10, true, 'https://docs.example/')]);
    browser.stop();
    expect(emit).not.toHaveBeenCalledWith('closed', expect.anything());
  });
});
