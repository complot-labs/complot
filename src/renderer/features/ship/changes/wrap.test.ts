import { describe, expect, it } from 'vitest';
import { wrapText } from './wrap';

/** The lines on screen, the later ones with what they are set in by. */
function shown(text: string, cells: number): string[] {
  const wrap = wrapText(text, cells);
  if (wrap === null) return [text];
  const starts = [0, ...wrap.breaks, text.length];
  return starts
    .slice(0, -1)
    .map(
      (start, index) =>
        (index === 0 ? '' : ' '.repeat(wrap.indent)) + text.slice(start, starts[index + 1]),
    );
}

describe('a long line of code', () => {
  it('is left alone while it fits', () => {
    expect(wrapText('const total = 1;', 16)).toBeNull();
    expect(wrapText('', 40)).toBeNull();
  });

  it('is cut after a space, the rest set in under its own code', () => {
    expect(shown('  const gross = lines.reduce((sum, line) => sum + line.price, 0);', 32)).toEqual([
      '  const gross = ',
      '    lines.reduce((sum, line) => ',
      '    sum + line.price, 0);',
    ]);
  });

  it('never loses or doubles a character, and never passes the edge', () => {
    const texts = [
      `${'a'.repeat(300)}`,
      `\t\tif (${'x && '.repeat(60)}y) {`,
      'import { a, b } from "../some/very/long/path/that/goes/on/and/on/without/a/single/space.js";',
      `${' '.repeat(90)}deep(${'value, '.repeat(30)})`,
      `// ${'日本語のコメント '.repeat(20)}`,
      `const faces = '${'😀'.repeat(80)}';`,
    ];
    for (const text of texts) {
      for (const cells of [20, 47, 80]) {
        const wrap = wrapText(text, cells);
        expect(wrap).not.toBeNull();
        const starts = [0, ...(wrap?.breaks ?? []), text.length];
        const parts = starts
          .slice(0, -1)
          .map((start, index) => text.slice(start, starts[index + 1]));
        expect(parts.join('')).toBe(text);
        for (const [index, part] of parts.entries()) {
          expect(part.length).toBeGreaterThan(0);
          const room = index === 0 ? cells : cells - (wrap?.indent ?? 0);
          // The space it was cut after may hang past the edge, unseen.
          if (!part.includes('\t')) expect(part.trimEnd().length).toBeLessThanOrEqual(room);
          // Half a character is never left at an edge.
          expect(/^[\udc00-\udfff]/.test(part)).toBe(false);
        }
      }
    }
  });
});
