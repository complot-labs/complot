import { describe, expect, it } from 'vitest';
import { fold, matchScore, rank } from './palette-match';

describe('palette matching', () => {
  it('ignores case and accents', () => {
    expect(fold('Configuración')).toBe('configuracion');
    expect(matchScore('Abrir configuración', 'CONFIGURACION')).toBeGreaterThan(0);
  });

  it('prefers the start, then a word start, then the inside, then word initials', () => {
    const start = matchScore('Toggle sidebar', 'tog');
    const word = matchScore('Toggle sidebar', 'side');
    const inside = matchScore('Toggle sidebar', 'bar');
    const loose = matchScore('Toggle sidebar', 'tosi');
    expect(start).toBeGreaterThan(word);
    expect(word).toBeGreaterThan(inside);
    expect(inside).toBeGreaterThan(loose);
    expect(loose).toBeGreaterThan(0);
    expect(matchScore('Toggle sidebar', 'xyz')).toBe(0);
    expect(matchScore('Show Agents', 'set')).toBe(0);
    expect(matchScore('Toggle side panel', 'tsp')).toBeGreaterThan(0);
  });

  it('ranks by score, keeps the given order on ties, and reads keywords at half weight', () => {
    const items = [
      { title: 'Open settings', keywords: ['preferences'] },
      { title: 'Show Agents' },
      { title: 'Settings: appearance' },
    ];
    expect(rank(items, 'set').map((item) => item.title)).toEqual([
      'Settings: appearance',
      'Open settings',
    ]);
    expect(rank(items, 'pref').map((item) => item.title)).toEqual(['Open settings']);
    expect(rank(items, ' ')).toEqual(items);
  });
});
