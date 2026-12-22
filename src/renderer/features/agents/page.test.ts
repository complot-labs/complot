import { describe, expect, it } from 'vitest';
import { readsAsPage } from './page';

describe('a line is a bubble, a page is not', () => {
  it('keeps short answers in a bubble', () => {
    expect(readsAsPage('Done.')).toBe(false);
    expect(readsAsPage('Two things:\n\n- The invoice\n- The box')).toBe(false);
  });

  it('reads a table, code, a picture or a heading as a page', () => {
    expect(readsAsPage('Prices:\n\n| Who | Now |\n|---|---|\n| Norte | 0.33 |')).toBe(true);
    expect(readsAsPage('Run this:\n\n```sh\nls\n```')).toBe(true);
    expect(readsAsPage('![Chart](chart.png)')).toBe(true);
    expect(readsAsPage('## What I found\n\nNothing.')).toBe(true);
    // A bar in a sentence is no table.
    expect(readsAsPage('Say yes | no')).toBe(false);
  });

  it('reads what runs past half a dozen lines as a page', () => {
    expect(readsAsPage(Array.from({ length: 6 }, () => 'One line').join('\n'))).toBe(false);
    expect(readsAsPage(Array.from({ length: 7 }, () => 'One line').join('\n'))).toBe(true);
    expect(readsAsPage('word '.repeat(130))).toBe(true);
  });
});
