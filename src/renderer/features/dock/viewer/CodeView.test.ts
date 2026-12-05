import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buildLineIndex, findAll, NO_MATCHES } from './lines';

// The window's own plumbing does not exist in a test.
vi.mock('../../../lib/host', () => ({ host: { call: vi.fn(), on: () => () => undefined } }));
vi.mock('../../../lib/errors', () => ({ reportError: () => undefined }));
vi.mock('../../../lib/bridge', () => ({ bridge: {} }));

const { CodeView } = await import('./CodeView');

const nothing = (): void => undefined;
const base = {
  label: 'Contents of app.ts',
  language: '',
  matches: NO_MATCHES,
  activeMatch: -1,
  selection: null,
  current: null,
  startLine: 1,
  onSelection: nothing,
  onCurrent: nothing,
  onSettled: nothing,
};

/** What the view draws before any effect runs: enough to see its lines, numbers and marks. */
describe('the reading view, as drawn', () => {
  const index = buildLineIndex('const a = 1;\nconst needle = a < 2;\n\tlast');

  it('draws every line with its number when lines wrap, and escapes the text', () => {
    const html = renderToStaticMarkup(createElement(CodeView, { ...base, index, wrap: true }));
    expect(html).toContain('aria-label="Contents of app.ts"');
    expect(html).toContain('data-wrap=""');
    expect(html.match(/class="dv-line"/g)).toHaveLength(3);
    expect(html).toContain(
      '<span class="dv-num">1</span><span class="dv-code">const a = 1;</span>',
    );
    expect(html).toContain('<span class="dv-code">const needle = a &lt; 2;</span>');
    expect(html).toContain('<span class="dv-num">3</span><span class="dv-code">\tlast</span>');
    // Room for the widest line number.
    expect(html).toContain('--dv-digits:1');
  });

  it('marks the matches, the picked lines and the line the person is on', () => {
    const matches = findAll(index.text, 'needle');
    const html = renderToStaticMarkup(
      createElement(CodeView, {
        ...base,
        index,
        wrap: true,
        matches,
        activeMatch: 0,
        selection: { anchor: 3, head: 2, origin: 'gutter' },
        current: 1,
      }),
    );
    expect(html).toContain('const <mark class="dv-hit" data-active="">needle</mark> = a &lt; 2;');
    expect(html).toContain('data-line="1" data-current=""');
    expect(html).toContain('data-line="2" data-picked=""');
    expect(html).toContain('data-line="3" data-picked=""');
    expect(html).not.toContain('data-line="1" data-picked');

    // Lines read from a selection of the text mark only their numbers.
    const marked = renderToStaticMarkup(
      createElement(CodeView, {
        ...base,
        index,
        wrap: true,
        selection: { anchor: 1, head: 1, origin: 'text' },
      }),
    );
    expect(marked).toContain('data-line="1" data-marked=""');
    expect(marked).not.toContain('data-picked');
  });

  it('puts no line in the document before it knows which are in sight', () => {
    // 50,000 lines, not wrapped: the lines come once the view has measured itself.
    const large = buildLineIndex(
      Array.from({ length: 50_000 }, (_, at) => `line ${at}`).join('\n'),
    );
    const html = renderToStaticMarkup(
      createElement(CodeView, { ...base, index: large, wrap: false }),
    );
    expect(html).not.toContain('dv-line');
    expect(html).toContain('--dv-digits:5');
    expect(html.length).toBeLessThan(600);
  });

  it('cuts a line too long to draw whole', () => {
    const long = buildLineIndex('x'.repeat(20_000));
    const html = renderToStaticMarkup(
      createElement(CodeView, { ...base, index: long, wrap: true }),
    );
    expect(html).toContain('<span class="dv-cut">…</span>');
    expect(html.length).toBeLessThan(6_000);
  });
});
