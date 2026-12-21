import { describe, expect, it } from 'vitest';
import { parseViewTree, SCREEN_LINES, screenWords } from './screen-tree';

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
