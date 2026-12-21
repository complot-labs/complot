import { describe, expect, it, vi } from 'vitest';
import type { PreviewChange } from '../../../../shared/preview';
import { mergeChanges, moved, previewTabIn, type ShowInput, showWay, typingInPanel } from './show';
import { readPreviewTab, showsStart } from './tab-state';

// The window's own plumbing does not exist in a test.
vi.mock('../../../lib/host', () => ({ host: {} }));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../../lib/settings', () => ({
  getSetting: () => undefined,
  setSetting: async () => undefined,
}));

const end: ShowInput = { phase: 'end', news: true, auto: true, closed: false, typing: false };

describe('showWay: once per thread, and the person wins', () => {
  it('comes to the front when a turn ends with something new', () => {
    expect(showWay(end)).toBe('front');
  });

  it('is there quietly while the turn works, and comes forward at its end', () => {
    expect(showWay({ ...end, phase: 'progress' })).toBe('quiet');
  });

  it('never comes back by itself once the person closed it in the thread', () => {
    expect(showWay({ ...end, closed: true })).toBe('none');
    expect(showWay({ ...end, closed: true, phase: 'progress' })).toBe('none');
  });

  it('does nothing when switched off, or when the turn brought nothing new', () => {
    expect(showWay({ ...end, auto: false })).toBe('none');
    expect(showWay({ ...end, news: false })).toBe('none');
  });

  it('only marks the tab while the person types in another tab of the panel', () => {
    expect(showWay({ ...end, typing: true })).toBe('quiet');
  });
});

describe('typingInPanel', () => {
  const element = (inPanel: boolean, editable: boolean) =>
    ({
      closest: (selector: string) => (selector === '.shell-panel' && inPanel ? {} : null),
      matches: () => editable,
    }) as unknown as Element;
  const doc = (active: Element | null, focused: boolean) =>
    ({ activeElement: active, hasFocus: () => focused }) as unknown as Document;

  it('is typing in a field of the panel (a terminal, an address field)', () => {
    expect(typingInPanel(doc(element(true, true), true), false)).toBe(true);
  });

  it('is not typing in the message box, or on a button of the panel', () => {
    expect(typingInPanel(doc(element(false, true), true), false)).toBe(false);
    expect(typingInPanel(doc(element(true, false), true), false)).toBe(false);
  });

  it("is typing in a live page of the panel: the keyboard left the app's own page", () => {
    expect(typingInPanel(doc(null, false), true)).toBe(true);
    expect(typingInPanel(doc(null, false), false)).toBe(false);
  });
});

describe('the preview tab', () => {
  it('follows another server or page file, and keeps the page the person went to on the same server', () => {
    const server = {
      kind: 'server',
      url: 'http://localhost:5174/',
      root: 'D:/a',
      refreshes: true,
    } as const;
    expect(moved('http://localhost:5173/about', server)).toBe(true);
    expect(moved('http://localhost:5174/about', server)).toBe(false);
    const file = {
      kind: 'file',
      url: 'http://127.0.0.1:9/b.html',
      root: 'D:/a',
      path: 'D:/a/b.html',
    } as const;
    expect(moved('http://127.0.0.1:9/a.html', file)).toBe(true);
    expect(moved('http://127.0.0.1:9/b.html#top', file)).toBe(false);
  });

  it('is found by its mark, and shows the one press only without a page', () => {
    const layout = {
      tabs: [
        { id: 'browser', kind: 'browser', state: {} },
        {
          id: 'browser:2',
          kind: 'browser',
          state: { preview: true, url: 'http://localhost:3000/' },
        },
      ],
      activeId: null,
      closed: [],
      width: null,
      open: null,
    };
    expect(previewTabIn(layout)?.id).toBe('browser:2');
    const start = { root: 'D:/a', name: 'shop', script: 'dev', command: 'vite' };
    expect(showsStart({ preview: true, previewStart: start })).toBe(true);
    expect(showsStart({ preview: true, previewStart: start, url: 'http://localhost:5173/' })).toBe(
      false,
    );
    expect(readPreviewTab({ preview: true, previewStart: { root: 'D:/a' } }).start).toBeNull();
  });
});

describe('mergeChanges', () => {
  it('keeps the end and the news of what waited while the window was hidden', () => {
    const target = {
      kind: 'server',
      url: 'http://localhost:3000/',
      root: 'D:/a',
      refreshes: false,
    } as const;
    const progress: PreviewChange = {
      threadId: 't',
      turnId: 'a',
      target,
      phase: 'progress',
      reload: false,
      news: true,
    };
    const later: PreviewChange = {
      threadId: 't',
      turnId: 'a',
      target,
      phase: 'end',
      reload: true,
      news: false,
    };
    expect(mergeChanges(progress, later)).toMatchObject({ phase: 'end', news: true, reload: true });
    expect(mergeChanges(undefined, later)).toBe(later);
  });
});
