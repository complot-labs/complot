import { describe, expect, it } from 'vitest';
import { glyphsInRow, keptOfTitle, type OptionalGlyph } from './fit';

const ALL: readonly OptionalGlyph[] = ['preview', 'find', 'wrap'];
const CODE: readonly OptionalGlyph[] = ['find', 'wrap'];

/** A 340 px panel: 324 px inside its padding; More and Edit always stand; a glyph is 28 px and a 2 px gap. */
const room = (inside: number, name: number) => ({ room: inside, kept: name + 2 * 30, glyph: 30 });

describe('which glyphs of the file tool row stand in it', () => {
  it('keeps every glyph while the row has room for them beside the name', () => {
    expect([...glyphsInRow(ALL, room(324, 60))]).toEqual(['preview', 'find', 'wrap']);
    expect([...glyphsInRow(CODE, room(324, 60))]).toEqual(['find', 'wrap']);
  });

  it('moves them into More one by one as the row runs short: Preview stays the longest', () => {
    // Room for two glyphs beside a long name.
    expect([...glyphsInRow(ALL, room(324, 200))]).toEqual(['preview', 'find']);
    // Room for one.
    expect([...glyphsInRow(ALL, room(324, 230))]).toEqual(['preview']);
    expect([...glyphsInRow(CODE, room(324, 230))]).toEqual(['find']);
    // None: every one is a row of More.
    expect([...glyphsInRow(ALL, room(324, 250))]).toEqual([]);
    expect([...glyphsInRow(ALL, room(200, 250))]).toEqual([]);
  });

  it('decides by what is measured, not by a fixed width', () => {
    // The same narrow row keeps every glyph beside a short name, and none beside a long one.
    expect(glyphsInRow(ALL, room(300, 40)).size).toBe(3);
    expect(glyphsInRow(ALL, room(300, 250)).size).toBe(0);
    // A wide row beside a very long name still keeps what fits.
    expect(glyphsInRow(ALL, room(700, 560)).size).toBe(2);
  });

  it('stands every glyph until the row is measured', () => {
    expect([...glyphsInRow(ALL, null)]).toEqual(['preview', 'find', 'wrap']);
    expect([...glyphsInRow([], room(324, 60))]).toEqual([]);
  });
});

describe('what of the path the tool row keeps beside its glyphs', () => {
  it('keeps the dots and the last 12 characters of a long name', () => {
    expect(keptOfTitle('docs/quarterly-planning-review-notes.md')).toBe('…iew-notes.md');
  });

  it('keeps a short name whole, with the separator before it', () => {
    expect(keptOfTitle('src/renderer/features/shell/SidePanelFrame.tsx')).toBe(
      '…/SidePanelFrame.tsx',
    );
  });

  it('keeps a path too short to cut in the middle whole: cutting its end would cut the name', () => {
    expect(keptOfTitle('docs/quarterly-review.md')).toBe('docs/quarterly-review.md');
    expect(keptOfTitle('app.ts')).toBe('app.ts');
  });
});
