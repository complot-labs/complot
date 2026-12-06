import { describe, expect, it } from 'vitest';
import { parseBlocks, type Tokens } from './blocks';

describe('the blocks of an answer', () => {
  it('keeps the lines the tool wrote', () => {
    // Recorded: a tool asked to count "one number per line" answered one number per
    // line; the thread drew "1 2 3 … 40" on one line.
    const [block] = parseBlocks('1\n2\n3');
    if (block === undefined) throw new Error('no block');
    expect(block.token.type).toBe('paragraph');
    const inline = (block.token as Tokens.Paragraph).tokens;
    expect(inline.filter((token) => token.type === 'br')).toHaveLength(2);
  });

  it('still parts paragraphs on a blank line', () => {
    const blocks = parseBlocks('One.\n\nTwo.');
    expect(blocks.map((block) => block.token.type)).toEqual(['paragraph', 'paragraph']);
  });
});
