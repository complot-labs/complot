import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '../i18n';
import { defaultSettings, settingSpecs } from '../settings';
import {
  buildIndex,
  CARDS,
  fold,
  groupHits,
  highlight,
  PAGE_IDS,
  PAGES,
  pageEntry,
  parseSettingsLink,
  parseSettingsRoute,
  ROWS,
  resultLines,
  rowEntry,
  type SearchEntry,
  search,
  settingsLink,
  settingsRoute,
} from './index';

const cardOf = (page: string, id: string) =>
  CARDS.find((card) => card.page === page && card.id === id);

describe('the schema', () => {
  it('declares every page once, in navigation order', () => {
    expect(PAGES.map((page) => page.id)).toEqual([...PAGE_IDS]);
  });

  it('gives every row a unique address, a card of its page and a label in both languages', () => {
    const seen = new Set<string>();
    for (const row of ROWS) {
      const key = `${row.page}/${row.id}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
      expect(row.id, key).toMatch(/^[a-z0-9][a-z0-9-]*$/);
      expect(cardOf(row.page, row.card), `${key} → card ${row.card}`).toBeDefined();
      for (const language of LANGUAGES) {
        expect(row.label(language).trim(), `${key} ${language}`).not.toBe('');
        expect(row.label(language), `${key} ${language}`).not.toMatch(/\.$/);
      }
    }
  });

  it('stands every row on a real setting, and every option on a value that setting accepts', () => {
    const defaults = defaultSettings();
    for (const row of ROWS) {
      if (row.setting === undefined) continue;
      const key = `${row.page}/${row.id}`;
      const spec = settingSpecs.get(row.setting);
      expect(spec, `${key} → ${row.setting}`).toBeDefined();
      if (spec === undefined) continue;
      if (row.control.kind === 'choice') {
        for (const option of row.control.options) {
          expect(spec.parse(option.value), `${key} option ${String(option.value)}`).toEqual(
            option.value,
          );
          for (const language of LANGUAGES) {
            expect(option.label(language).trim()).not.toBe('');
          }
        }
        expect(
          row.control.options.some((option) => option.value === defaults[row.setting as never]),
          `${key}: the default is one of its options`,
        ).toBe(true);
      }
      if (row.control.kind === 'slider' || row.control.kind === 'stepper') {
        expect(spec.parse(row.control.min), `${key} min`).toBe(row.control.min);
        expect(spec.parse(row.control.max), `${key} max`).toBe(row.control.max);
      }
      if (row.control.kind === 'toggle') expect(typeof defaults[row.setting]).toBe('boolean');
    }
  });

  it('keeps helper lines for the few rows that grant power or cannot be undone', () => {
    const withHelper = ROWS.filter((row) => row.helper !== undefined).map(
      (row) => `${row.page}/${row.id}`,
    );
    expect(withHelper).toEqual(['git/name']);
    const optionHelpers = ROWS.flatMap((row) =>
      row.control.kind === 'choice'
        ? row.control.options
            .filter((option) => option.helper !== undefined)
            .map((option) => `${row.page}/${row.id}=${String(option.value)}`)
        : [],
    );
    expect(optionHelpers).toEqual(['browser/code-mode=free']);
  });
});

describe('addresses', () => {
  it('reads links and routes', () => {
    expect(parseSettingsLink('complot://settings')).toEqual({ page: null, row: null });
    expect(parseSettingsLink('complot://settings/git')).toEqual({ page: 'git', row: null });
    expect(parseSettingsLink('complot://settings/git/branch-prefix')).toEqual({
      page: 'git',
      row: 'branch-prefix',
    });
    expect(parseSettingsLink('COMPLOT://settings/appearance/theme?x=1')).toEqual({
      page: 'appearance',
      row: 'theme',
    });
    expect(parseSettingsRoute('#/settings/appearance/theme')).toEqual({
      page: 'appearance',
      row: 'theme',
    });
    expect(parseSettingsRoute('/settings')).toEqual({ page: null, row: null });
  });

  it('refuses what is not an address of Settings', () => {
    expect(parseSettingsLink('https://settings/git')).toBeNull();
    expect(parseSettingsLink('complot://threads/1')).toBeNull();
    expect(parseSettingsLink('complot://settings/nowhere')).toBeNull();
    expect(parseSettingsLink('complot://settings/git/<script>')).toBeNull();
    expect(parseSettingsLink(`complot://settings/git/${'a'.repeat(600)}`)).toBeNull();
    expect(parseSettingsRoute('/dev/settings')).toBeNull();
    expect(parseSettingsRoute('/settingsx')).toBeNull();
  });

  it('writes what it reads', () => {
    expect(settingsLink('git', 'branch-prefix')).toBe('complot://settings/git/branch-prefix');
    expect(settingsRoute('git')).toBe('/settings/git');
    expect(parseSettingsRoute(settingsRoute('shortcuts', 'shell.toggleSidebar'))).toEqual({
      page: 'shortcuts',
      row: 'shell.toggleSidebar',
    });
  });
});

describe('search', () => {
  const entries: SearchEntry[] = [
    ...PAGES.map(pageEntry),
    ...ROWS.map((row) => rowEntry(row, cardOf(row.page, row.card))),
    {
      key: 'shortcuts/shell.toggleSidebar',
      kind: 'shortcut',
      page: 'shortcuts',
      row: 'shell.toggleSidebar',
      title: (language) =>
        language === 'es' ? 'Mostrar u ocultar la barra lateral' : 'Toggle the sidebar',
      keys: 'Ctrl+B',
    },
    {
      key: 'models/demo/opus',
      kind: 'live',
      page: 'models',
      row: 'provider-demo',
      title: () => 'Demo Opus 4.1',
      terms: ['Extra high', 'Bypass permissions'],
    },
  ];
  const index = buildIndex(entries);
  const keys = (query: string, language: 'en' | 'es' = 'en') =>
    search(index, query, language).map((hit) => hit.entry.key);

  it('folds case and accents', () => {
    expect(fold('Código  ÁÉÍ ñ')).toBe('codigo  aei n');
    expect(keys('codigo', 'es')).toContain('code');
    expect(keys('CÓDIGO', 'en')).toContain('code');
  });

  it('finds a row by its label in either language, whatever the interface language is', () => {
    expect(keys('tema', 'en')[0]).toBe('appearance/theme');
    expect(keys('theme', 'es')[0]).toBe('appearance/theme');
    expect(keys('idioma', 'en')).toContain('general/language');
    const hit = search(index, 'tema', 'en')[0];
    expect(hit?.title).toBe('Theme');
    expect(hit?.via?.text).toBe('Tema');
  });

  it('ranks exact, then prefix, then word prefix, then inside', () => {
    const order = keys('font');
    expect(order.indexOf('appearance/font')).toBe(0);
    expect(order.indexOf('appearance/font')).toBeLessThan(order.indexOf('appearance/font-family'));
    const git = keys('git');
    expect(git[0]).toBe('git');
  });

  it('needs every word, and lets the page name be one of them', () => {
    expect(keys('git prefix')).toContain('git/branch-prefix');
    expect(keys('git zebra')).toEqual([]);
    expect(keys('appearance contrast')[0]).toBe('appearance/contrast');
  });

  it('finds options, keywords, a tool’s own words and live entries', () => {
    expect(keys('squash')).toContain('git/merge-method');
    expect(keys('frosted')).toContain('appearance/window');
    expect(keys('extra high')).toContain('models/demo/opus');
    expect(keys('bypass')).toContain('models/demo/opus');
    expect(keys('opus 4.1')[0]).toBe('models/demo/opus');
  });

  it('finds a shortcut by its name and by its keys', () => {
    expect(keys('sidebar')).toContain('shortcuts/shell.toggleSidebar');
    expect(keys('ctrl+b')[0]).toBe('shortcuts/shell.toggleSidebar');
    expect(keys('ctrl b')).toContain('shortcuts/shell.toggleSidebar');
    expect(keys('barra lateral', 'en')).toContain('shortcuts/shell.toggleSidebar');
  });

  it('marks the characters that matched', () => {
    expect(highlight('Código de color', ['codigo'])).toEqual([[0, 6]]);
    expect(highlight('Branch prefix', ['pre', 'br'])).toEqual([
      [0, 2],
      [7, 10],
    ]);
    const hit = search(index, 'them', 'en')[0];
    expect(hit?.ranges).toEqual([[0, 4]]);
  });

  it('groups by page, best page first, and returns nothing for nothing', () => {
    expect(search(index, '   ', 'en')).toEqual([]);
    const groups = groupHits(search(index, 'color', 'en'));
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups) {
      expect(group.hits.every((hit) => hit.entry.page === group.page)).toBe(true);
    }
  });

  it('lists a page that matches once: it heads its group, never a line under it', () => {
    // "color" finds rows of Appearance and Appearance itself (by its keyword "colors").
    const groups = groupHits(search(index, 'color', 'en'));
    const appearance = groups.find((group) => group.page === 'appearance');
    expect(appearance?.head?.entry.key).toBe('appearance');
    expect(appearance?.hits.length).toBeGreaterThan(0);
    // The keys walk the lines as they are drawn: the head first, then what is under it.
    const lines = resultLines(groups).map((hit) => hit.entry.key);
    expect(lines.indexOf('appearance')).toBeLessThan(lines.indexOf('appearance/accent'));
    for (const group of groups) {
      expect(group.hits.some((hit) => hit.entry.kind === 'page')).toBe(false);
    }
    // The page alone: one line, the head, with nothing under it.
    const alone = groupHits(search(index, 'appearance', 'en')).find(
      (group) => group.page === 'appearance',
    );
    expect(alone?.head?.entry.key).toBe('appearance');
    expect(alone?.hits).toEqual([]);
    // A group whose page did not match keeps the page's name as a plain label.
    const shortcutsOnly = groupHits(search(index, 'ctrl+b', 'en')).find(
      (group) => group.page === 'shortcuts',
    );
    expect(shortcutsOnly?.head).toBeNull();
  });

  it('keeps one entry per key', () => {
    const twice = buildIndex([...entries, ...entries]);
    expect(
      search(twice, 'theme', 'en').filter((hit) => hit.entry.key === 'appearance/theme'),
    ).toHaveLength(1);
  });
});
