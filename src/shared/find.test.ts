import { describe, expect, it } from 'vitest';
import { fold, matchesIn, plainText, wordsOf } from './find';

describe('comparing words as a person means them', () => {
  it('sets capitals and accents aside and keeps every place', () => {
    const text = 'La Configuración del Señor Ñandú';
    expect(fold(text)).toBe('la configuracion del senor nandu');
    expect(fold(text).length).toBe(text.length);
    const [match] = matchesIn(text, 'CONFIGURACION');
    expect(text.slice(match?.start, match?.end)).toBe('Configuración');
  });

  it('keeps places after letters that fold to more than one', () => {
    const text = 'Straße 😀 İstanbul login';
    const [match] = matchesIn(text, 'login');
    expect(text.slice(match?.start, match?.end)).toBe('login');
  });

  it('finds every place, never two over one another, and nothing for no words', () => {
    expect(matchesIn('aaaa', 'aa')).toEqual([
      { start: 0, end: 2 },
      { start: 2, end: 4 },
    ]);
    expect(matchesIn('a.c abc', '.')).toHaveLength(1);
    expect(matchesIn('text', '')).toEqual([]);
  });

  it('takes each word of a query once', () => {
    expect(wordsOf('  cart  total cart ')).toEqual(['cart', 'total']);
  });

  it('reads an answer without its marks', () => {
    expect(
      plainText('## Title\n- **bold** and `code` in [a link](https://x.y/z)\n```ts\nlet a\n```'),
    ).toBe('Title\nbold and code in a link\n\nlet a\n');
  });
});
