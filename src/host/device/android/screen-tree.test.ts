import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseViewTree, pressReach, SCREEN_LINES, screenWords } from './screen-tree';

/** Trees the emulator dumped (`scripts/device-look-live.ts --parts dumps`), kept as they came. */
const real = (name: string): string =>
  readFileSync(join(import.meta.dirname, 'fixtures', `${name}.xml`), 'utf8');
const SCREEN_SIZE = { width: 1080, height: 2424 };

/** The reference a line gives a control, by its words. */
function refOf(lines: readonly string[], words: string): string {
  const line = lines.find((entry) => entry.includes(`"${words}" [`));
  const ref = /\[(d\d+)\]/.exec(line ?? '')?.[1];
  if (ref === undefined) throw new Error(`no control "${words}" in:\n${lines.join('\n')}`);
  return ref;
}

const node = (attrs: Record<string, string>, children = ''): string => {
  const all = {
    text: '',
    'resource-id': '',
    class: 'android.view.ViewGroup',
    package: 'host.exp.exponent',
    'content-desc': '',
    checkable: 'false',
    checked: 'false',
    clickable: 'false',
    enabled: 'true',
    focusable: 'false',
    focused: 'false',
    scrollable: 'false',
    'long-clickable': 'false',
    password: 'false',
    selected: 'false',
    bounds: '[0,0][1080,2424]',
    ...attrs,
  };
  const head = Object.entries(all)
    .map(([key, value]) => `${key}="${value}"`)
    .join(' ');
  return children === '' ? `<node ${head} />` : `<node ${head}>${children}</node>`;
};

/** A small app's screen as the system dumps it: a heading, a count, a pressable around its label. */
const SCREEN = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">${node(
  { class: 'android.widget.FrameLayout' },
  node(
    {},
    [
      node({ class: 'android.view.ViewGroup', bounds: '[0,0][1080,2424]' }),
      node({
        class: 'android.widget.TextView',
        text: 'Hello from Expo Min',
        bounds: '[200,1100][880,1180]',
      }),
      node({
        class: 'android.widget.TextView',
        text: 'Pressed 0 times',
        bounds: '[380,1200][700,1250]',
      }),
      node(
        {
          class: 'android.view.ViewGroup',
          'content-desc': 'Count',
          clickable: 'true',
          focusable: 'true',
          bounds: '[440,1300][640,1400]',
        },
        node({ class: 'android.widget.TextView', text: 'Count', bounds: '[480,1320][600,1380]' }),
      ),
      node(
        { class: 'android.view.ViewGroup', clickable: 'true', bounds: '[40,40][160,160]' },
        node({
          class: 'android.widget.TextView',
          text: 'Menu &amp; more',
          bounds: '[50,50][150,150]',
        }),
      ),
      node({
        class: 'android.widget.EditText',
        text: 'secret',
        password: 'true',
        clickable: 'true',
        focused: 'true',
        bounds: '[40,1500][1040,1600]',
      }),
      node({
        class: 'android.widget.Switch',
        text: 'Dark',
        checkable: 'true',
        checked: 'true',
        clickable: 'true',
        bounds: '[40,1700][1040,1800]',
      }),
      node({ class: 'android.widget.TextView', text: 'Below', bounds: '[0,3000][100,3100]' }),
    ].join(''),
  ),
)}</hierarchy>`;

describe('screenWords', () => {
  it('says the texts and the controls, each control once with a reference where it is pressed', () => {
    const words = screenWords(SCREEN, { width: 1080, height: 2424 });
    expect(words.app).toBe('host.exp.exponent');
    expect(words.lines).toEqual([
      '- text "Hello from Expo Min"',
      '- text "Pressed 0 times"',
      '- button "Count" [d1]',
      '- button "Menu & more" [d2]',
      '- field (password, never read) [d3] focused',
      '- switch "Dark" [d4] checked',
    ]);
    expect(words.refs.get('d1')).toEqual({
      x: 540,
      y: 1350,
      box: { x: 440, y: 1300, width: 200, height: 100 },
      name: 'Count',
    });
    expect(words.more).toBe(0);
  });

  it('is bounded, and counts what it left out', () => {
    const many = Array.from({ length: SCREEN_LINES + 20 }, (_, i) =>
      node({ class: 'android.widget.TextView', text: `Row ${i}`, bounds: '[0,0][100,40]' }),
    ).join('');
    const words = screenWords(`<hierarchy>${node({}, many)}</hierarchy>`, {
      width: 1080,
      height: 2424,
    });
    expect(words.lines).toHaveLength(SCREEN_LINES);
    expect(words.more).toBe(20);
  });

  it('reads nothing from text that holds no hierarchy', () => {
    expect(parseViewTree('ERROR: could not get idle state.')).toBeNull();
    expect(screenWords('', { width: 1, height: 1 }).lines).toEqual([]);
  });
});

describe('where a press by reference lands', () => {
  it('Expo Go’s menu over the app: Count is covered by the menu’s Reload row, as round 4 met it', () => {
    const tree = real('menu-over-app');
    const words = screenWords(tree, SCREEN_SIZE);
    const count = refOf(words.lines, 'Count');
    expect(words.lines).toContain(`- button "Count" [${count}] (covered)`);
    const at = words.refs.get(count);
    if (at === undefined) throw new Error('no Count');
    expect(pressReach(tree, at)).toEqual({ kind: 'covered', by: 'Reload' });
    // The menu's own rows are what a press there reaches.
    const reload = words.refs.get(refOf(words.lines, 'Reload'));
    if (reload === undefined) throw new Error('no Reload');
    expect(pressReach(tree, reload)).toEqual({ kind: 'reaches' });
    expect(words.lines.filter((line) => line.endsWith('(covered)'))).toEqual([
      `- button "Count" [${count}] (covered)`,
    ]);
  });

  it('the plain app screen: Count is what a press at its middle reaches', () => {
    const tree = real('app');
    const words = screenWords(tree, SCREEN_SIZE);
    const count = refOf(words.lines, 'Count');
    expect(words.lines).toContain(`- button "Count" [${count}]`);
    const at = words.refs.get(count);
    if (at === undefined) throw new Error('no Count');
    expect(pressReach(tree, at)).toEqual({ kind: 'reaches' });
    expect(words.lines.some((line) => line.endsWith('(covered)'))).toBe(false);
  });

  it('full-screen layers drawn after the control that take no presses cover nothing', () => {
    const tree = real('app');
    // This app draws two such layers over everything, after Count (`drawing-order` 6 and 7
    // against Count's 4): neither takes a press.
    const layers = [...tree.matchAll(/<node [^>]*bounds="\[0,0\]\[1080,2424\]"[^>]*>/g)]
      .map((match) => match[0])
      .filter((tag) => /drawing-order="[67]"/.test(tag));
    expect(layers).toHaveLength(2);
    for (const tag of layers) expect(tag).toContain('clickable="false"');
    const words = screenWords(tree, SCREEN_SIZE);
    const at = words.refs.get(refOf(words.lines, 'Count'));
    if (at === undefined) throw new Error('no Count');
    expect(pressReach(tree, at)).toEqual({ kind: 'reaches' });
  });

  it('a control under the menu’s backdrop is covered by a control with no words', () => {
    const tree = real('menu-over-header');
    const words = screenWords(tree, SCREEN_SIZE);
    const count = refOf(words.lines, 'Count');
    expect(words.lines).toContain(`- button "Count" [${count}] (covered)`);
    const at = words.refs.get(count);
    if (at === undefined) throw new Error('no Count');
    expect(pressReach(tree, at)).toEqual({ kind: 'covered', by: '' });
  });

  it('a control no longer where the reading saw it is gone', () => {
    const tree = real('menu-over-app');
    expect(
      pressReach(tree, { x: 50, y: 50, box: { x: 0, y: 0, width: 100, height: 100 } }),
    ).toEqual({ kind: 'gone' });
  });
});
