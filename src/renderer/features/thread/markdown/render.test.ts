import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BlockStream, parseBlocks } from './blocks';
import { type RenderContext, renderBlock } from './render';

// The parts a block can hold reach for the window's bridge when they load; none is used here.
vi.mock('../../../lib/bridge', () => ({ bridge: {} }));

const context = (live: boolean, fadeFrom: number): RenderContext => ({
  live,
  fadeFrom,
  words: { count: 0 },
  onOpenLink: undefined,
  onOpenFile: undefined,
  onViewMedia: undefined,
});

/** The markup of the block that is being written, with the words from `fadeFrom` on coming in. */
function drawLive(source: string, fadeFrom: number): { html: string; words: number } {
  const blocks = new BlockStream().update(source);
  const block = blocks.at(-1);
  if (block === undefined) throw new Error('no block');
  const drawing = context(true, fadeFrom);
  const html = renderToStaticMarkup(
    createElement(Fragment, null, renderBlock(block.token, block.key, drawing)),
  );
  return { html, words: drawing.words.count };
}

const text = (html: string): string => html.replace(/<[^>]*>/g, '');

describe('the block being written', () => {
  it('marks the words that are coming in, and leaves the others as plain text', () => {
    const { html, words } = drawLive('The total is the sum of every line', 5);
    expect(words).toBe(8);
    // Five words are there already: one run of text, no element around any of them.
    expect(html).toContain('<p>The total is the sum <span class="th-word">of</span>');
    expect(html.split('class="th-word"').length - 1).toBe(3);
    // The fade is the style sheet's: no word carries a style of its own.
    expect(html).not.toContain('style=');
  });

  it('reads the same whatever is coming in', () => {
    const source = 'A cart holds **line items**, each with a `price` and a quantity.';
    const all = drawLive(source, 0);
    const none = drawLive(source, Number.POSITIVE_INFINITY);
    const some = drawLive(source, 4);
    expect(text(all.html)).toBe(text(none.html));
    expect(text(some.html)).toBe(text(none.html));
    expect(none.html).not.toContain('th-word');
    expect(all.words).toBe(none.words);
  });

  it('marks inline code as one word', () => {
    const { html } = drawLive('Call `total(cart)` now', 1);
    expect(html).toContain('<code class="th-word">total(cart)</code>');
  });
});

describe('a finished block', () => {
  it('has no word marked: it is drawn once, as plain text', () => {
    const [block] = parseBlocks('The total is the sum of every line');
    if (block === undefined) throw new Error('no block');
    const html = renderToStaticMarkup(
      createElement(
        Fragment,
        null,
        renderBlock(block.token, block.key, context(false, Number.POSITIVE_INFINITY)),
      ),
    );
    expect(html).toBe('<p>The total is the sum of every line</p>');
  });
});
