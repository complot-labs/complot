import { describe, expect, it } from 'vitest';
import type { HistoryEntry } from '../../../../shared/dock';
import {
  chosenDestination,
  destinationOf,
  deviceBox,
  hostOf,
  memoryOf,
  moveHighlight,
  pageName,
  readState,
  sameAddress,
  shownAddress,
  suggestionsOf,
} from './address';

const visited = (url: string, title = ''): HistoryEntry => ({
  url,
  title,
  visits: 1,
  lastVisit: 1,
});

describe('what Enter does with typed text', () => {
  it('goes to anything that reads as an address', () => {
    expect(destinationOf('example.test', 'duckduckgo')).toEqual({
      kind: 'navigate',
      url: 'https://example.test/',
    });
    expect(destinationOf(' localhost:5173/app ', 'duckduckgo')).toEqual({
      kind: 'navigate',
      url: 'http://localhost:5173/app',
    });
    expect(destinationOf('http://127.0.0.1:8080/a?b=1', 'duckduckgo')?.url).toBe(
      'http://127.0.0.1:8080/a?b=1',
    );
  });

  it('searches for everything else with the chosen engine', () => {
    const found = destinationOf('how to center a div', 'duckduckgo');
    expect(found?.kind).toBe('search');
    expect(found?.url).toBe('https://duckduckgo.com/?q=how%20to%20center%20a%20div');
    // One word without a dot is words, not a site.
    expect(destinationOf('typescript', 'duckduckgo')?.kind).toBe('search');
    // Another scheme does not open here: it is searched for, never run.
    expect(destinationOf('javascript:alert(1)', 'duckduckgo')?.kind).toBe('search');
    expect(destinationOf('file:///C:/secret.txt', 'duckduckgo')?.kind).toBe('search');
    // An engine that is not in the list means the default one.
    expect(destinationOf('two words', 'nope')?.url).toBe(
      destinationOf('two words', 'duckduckgo')?.url,
    );
    expect(destinationOf('two words', 'startpage')?.url).not.toBe(
      destinationOf('two words', 'duckduckgo')?.url,
    );
  });

  it('does nothing with nothing', () => {
    expect(destinationOf('', 'duckduckgo')).toBeNull();
    expect(destinationOf('   ', 'duckduckgo')).toBeNull();
  });
});

describe('how an address reads', () => {
  it('drops the scheme at rest, and the lone slash of a bare site', () => {
    expect(shownAddress('https://example.test/')).toBe('example.test');
    expect(shownAddress('http://localhost:5173/')).toBe('localhost:5173');
    expect(shownAddress('https://example.test/docs/')).toBe('example.test/docs/');
    expect(shownAddress('https://example.test/a?b=1#c')).toBe('example.test/a?b=1#c');
    expect(shownAddress('about:blank')).toBe('');
    expect(shownAddress('')).toBe('');
  });

  it('names a page by its title, else its host, else the fallback', () => {
    expect(pageName('  Docs  ', 'https://example.test/', 'New page')).toBe('Docs');
    expect(pageName('', 'http://localhost:5173/app', 'New page')).toBe('localhost:5173');
    expect(pageName(null, null, 'New page')).toBe('New page');
    expect(pageName(null, 'not an address', 'New page')).toBe('New page');
    expect(hostOf('https://example.test:8443/x')).toBe('example.test:8443');
  });

  it('knows two spellings of one address', () => {
    expect(sameAddress('example.test', 'https://example.test/')).toBe(true);
    expect(sameAddress('localhost:3000', 'http://localhost:3000/')).toBe(true);
    expect(sameAddress('https://example.test/a', 'https://example.test/b')).toBe(false);
    expect(sameAddress('http://localhost:3000/#/a', 'http://localhost:3000/#/b')).toBe(false);
    expect(sameAddress('', '')).toBe(false);
  });
});

describe('the list under the address field', () => {
  const history = [
    visited('http://localhost:5173/', 'Vite app'),
    visited('http://localhost:5173/settings', 'Settings'),
  ];

  it('lists the visited pages, then a search for words that are not an address', () => {
    expect(suggestionsOf('local', history)).toEqual([
      { kind: 'page', url: 'http://localhost:5173/', title: 'Vite app' },
      { kind: 'page', url: 'http://localhost:5173/settings', title: 'Settings' },
      { kind: 'search', query: 'local' },
    ]);
    // An address needs no search row: Enter goes there.
    expect(suggestionsOf('localhost:5173', history).map((row) => row.kind)).toEqual([
      'page',
      'page',
    ]);
    expect(suggestionsOf('  ', history)).toEqual([]);
    expect(suggestionsOf('local', history, 1)).toHaveLength(2);
    expect(suggestionsOf('new words', [])).toEqual([{ kind: 'search', query: 'new words' }]);
  });

  it('moves through the rows and back to the field', () => {
    expect(moveHighlight(-1, 3, 'ArrowDown')).toBe(0);
    expect(moveHighlight(1, 3, 'ArrowDown')).toBe(2);
    expect(moveHighlight(2, 3, 'ArrowDown')).toBe(-1);
    expect(moveHighlight(-1, 3, 'ArrowUp')).toBe(2);
    expect(moveHighlight(0, 3, 'ArrowUp')).toBe(-1);
    expect(moveHighlight(5, 0, 'ArrowDown')).toBe(-1);
    // Rows that went away since the last key do not strand the highlight.
    expect(moveHighlight(7, 2, 'ArrowUp')).toBe(0);
  });

  it('takes the highlighted row on Enter, else what was typed', () => {
    const rows = suggestionsOf('local', history);
    expect(chosenDestination('local', rows, 1, 'duckduckgo')).toEqual({
      kind: 'navigate',
      url: 'http://localhost:5173/settings',
    });
    expect(chosenDestination('local', rows, 2, 'duckduckgo')?.kind).toBe('search');
    expect(chosenDestination('local', rows, -1, 'duckduckgo')?.kind).toBe('search');
    expect(chosenDestination('example.test', [], -1, 'duckduckgo')).toEqual({
      kind: 'navigate',
      url: 'https://example.test/',
    });
  });
});

describe('what a tab remembers', () => {
  it('reads a state that came back from storage, whatever is in it', () => {
    expect(readState({})).toEqual({ tabId: null, url: null, title: null, device: 'desktop' });
    expect(
      readState({ tabId: 'a1', url: 'https://example.test/', title: 'T', device: 'phone' }),
    ).toEqual({ tabId: 'a1', url: 'https://example.test/', title: 'T', device: 'phone' });
    expect(readState({ tabId: 7, url: '', device: 'watch' })).toEqual({
      tabId: null,
      url: null,
      title: null,
      device: 'desktop',
    });
  });

  it('follows the address at once and the title when the page has loaded', () => {
    const state = readState({ tabId: 'a1', url: 'https://example.test/', title: 'Home' });
    // Nothing changed: nothing to save.
    expect(
      memoryOf(state, { url: 'https://example.test/', title: 'Home', loading: false }),
    ).toBeNull();
    // Reloading the same page saves nothing either.
    expect(memoryOf(state, { url: 'https://example.test/', title: '', loading: true })).toBeNull();
    // It moved: the address follows and the old title goes.
    expect(
      memoryOf(state, { url: 'https://example.test/docs', title: 'Home', loading: true }),
    ).toEqual({
      url: 'https://example.test/docs',
      title: undefined,
    });
    expect(
      memoryOf(state, { url: 'https://example.test/docs', title: ' Docs ', loading: false }),
    ).toEqual({ url: 'https://example.test/docs', title: 'Docs' });
    expect(
      memoryOf(state, { url: 'https://example.test/', title: 'Start', loading: false }),
    ).toEqual({
      url: 'https://example.test/',
      title: 'Start',
    });
    // An empty page is not worth remembering, and neither is an address longer than a tab may keep.
    expect(memoryOf(state, { url: 'about:blank', title: '', loading: false })).toBeNull();
    expect(
      memoryOf(state, {
        url: `https://example.test/${'a'.repeat(3000)}`,
        title: 'Long',
        loading: false,
      }),
    ).toBeNull();
  });
});

describe('device widths', () => {
  it('gives a device its width, or the room there is', () => {
    expect(deviceBox('desktop', 500)).toEqual({ width: null, wanted: null, clamped: false });
    expect(deviceBox('phone', 500)).toEqual({ width: 390, wanted: 390, clamped: false });
    expect(deviceBox('tablet', 612.6)).toEqual({ width: 612, wanted: 768, clamped: true });
    expect(deviceBox('phone', 340)).toEqual({ width: 340, wanted: 390, clamped: true });
    // Not measured yet: the width it asks for.
    expect(deviceBox('tablet', 0)).toEqual({ width: 768, wanted: 768, clamped: false });
  });
});
