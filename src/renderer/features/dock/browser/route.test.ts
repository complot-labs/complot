import { describe, expect, it } from 'vitest';
import type { DockTab } from '../../../../shared/dock';
import { requestUrl, routeBrowser } from './route';

const tab = (id: string, state: Record<string, unknown> = {}): DockTab => ({
  id,
  kind: 'browser',
  state,
});
const none = (): string | null => null;

describe('which browser tab answers a request', () => {
  it('opens an empty tab when the thread has none', () => {
    expect(routeBrowser(null, [], null, none)).toEqual({ state: {} });
    expect(routeBrowser('example.test', [], null, none)).toEqual({
      state: { url: 'https://example.test/' },
    });
  });

  it('shows the browser tab in front when no address is asked for', () => {
    const tabs = [tab('browser'), tab('browser:2', { url: 'https://example.test/' })];
    expect(routeBrowser(null, tabs, 'browser:2', none)).toEqual({ tabId: 'browser:2' });
    // Another kind of tab is in front: the first browser tab.
    expect(routeBrowser(null, tabs, 'files', none)).toEqual({ tabId: 'browser' });
    expect(routeBrowser('  ', tabs, 'files', none)).toEqual({ tabId: 'browser' });
  });

  it('goes to the tab already showing the address, however it was typed', () => {
    const tabs = [
      tab('browser', { url: 'https://docs.example.test/' }),
      tab('browser:2', { url: 'http://localhost:5173/' }),
    ];
    expect(routeBrowser('localhost:5173', tabs, 'browser', none)).toEqual({ tabId: 'browser:2' });
    expect(routeBrowser('https://docs.example.test', tabs, 'browser:2', none)).toEqual({
      tabId: 'browser',
    });
  });

  it('judges a loaded tab by the page it shows now, not by what it remembers', () => {
    const tabs = [tab('browser', { tabId: 'e1', url: 'http://localhost:5173/' })];
    const live = (id: string): string | null => (id === 'e1' ? 'http://localhost:5173/next' : null);
    expect(routeBrowser('localhost:5173/next', tabs, 'browser', live)).toEqual({
      tabId: 'browser',
    });
    expect(routeBrowser('localhost:5173', tabs, 'browser', live)).toEqual({
      state: { url: 'http://localhost:5173/' },
    });
  });

  it('uses the tab in front when it is empty, else opens a new one', () => {
    expect(routeBrowser('example.test', [tab('browser')], 'browser', none)).toEqual({
      tabId: 'browser',
    });
    // A page that only ever showed nothing is empty too.
    const blank = [tab('browser', { tabId: 'e1' })];
    expect(routeBrowser('example.test', blank, 'browser', () => 'about:blank')).toEqual({
      tabId: 'browser',
    });
    const busy = [tab('browser', { url: 'https://docs.example.test/' })];
    expect(routeBrowser('example.test', busy, 'browser', none)).toEqual({
      state: { url: 'https://example.test/' },
    });
    // Words are not an address to remember: the tab that opens searches for them itself.
    expect(routeBrowser('two words', busy, 'browser', none)).toEqual({ state: {} });
  });

  it('reads the address of a request', () => {
    expect(requestUrl({ kind: 'browser', url: ' http://127.0.0.1:4000/ ' })).toBe(
      'http://127.0.0.1:4000/',
    );
    expect(requestUrl({ kind: 'browser' })).toBeNull();
    expect(requestUrl({ kind: 'browser', url: 7 })).toBeNull();
    expect(requestUrl({ kind: 'browser', url: '' })).toBeNull();
  });
});
