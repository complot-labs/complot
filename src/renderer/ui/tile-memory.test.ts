import { describe, expect, it } from 'vitest';
import { keepTile, keptTile } from './tile-memory';

describe('the small pictures kept for the sent message', () => {
  it('gives back the last one of a file, and nothing for a file it never saw', () => {
    keepTile('C:/a.png', { src: 'data:image/webp;base64,1', length: null });
    keepTile('C:/a.png', { src: 'data:image/webp;base64,2', length: null });
    expect(keptTile('C:/a.png')?.src).toBe('data:image/webp;base64,2');
    expect(keptTile('C:/b.png')).toBeNull();
  });

  it('lets the oldest go', () => {
    keepTile('C:/old.png', { src: 'old', length: null });
    for (let at = 0; at < 80; at++) keepTile(`C:/${at}.png`, { src: String(at), length: '0:07' });
    expect(keptTile('C:/old.png')).toBeNull();
    expect(keptTile('C:/79.png')).toEqual({ src: '79', length: '0:07' });
  });
});
