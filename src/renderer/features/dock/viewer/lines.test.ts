import { describe, expect, it } from 'vitest';
import {
  buildLineIndex,
  countLines,
  detectIndent,
  findAll,
  firstMatchFrom,
  headOf,
  hitsInLine,
  leadingSpace,
  lineOfOffset,
  linesText,
  lineText,
  offsetOf,
  paintLine,
  parsePosition,
  positionOf,
  shiftLines,
  windowOf,
} from './lines';

/** A source file of `count` lines, like the one the scripted run opens. */
function largeFile(count: number): string {
  const lines: string[] = [];
  for (let line = 1; line <= count; line++) {
    lines.push(
      line % 50 === 0
        ? `// section ${line / 50}: needle here`
        : `export const value${line} = compute(${line}, 'text ${line}');`,
    );
  }
  return lines.join('\n');
}

describe('a 50,000-line file', () => {
  const text = largeFile(50_000);

  it('is indexed once, quickly, and any line is a lookup', () => {
    const started = performance.now();
    const index = buildLineIndex(text);
    const took = performance.now() - started;
    expect(index.count).toBe(50_000);
    expect(countLines(text)).toBe(50_000);
    // One pass over ~2.7 MB of text: far under a frame on any machine; the bound only catches a quadratic slip.
    expect(took).toBeLessThan(400);

    expect(lineText(index, 0)).toBe("export const value1 = compute(1, 'text 1');");
    expect(lineText(index, 49)).toBe('// section 1: needle here');
    expect(lineText(index, 49_999)).toBe('// section 1000: needle here');
    expect(lineText(index, 50_000)).toBe('');

    const lookups = performance.now();
    for (let at = 0; at < 50_000; at += 7) lineText(index, at);
    for (let offset = 0; offset < text.length; offset += 997) lineOfOffset(index, offset);
    expect(performance.now() - lookups).toBeLessThan(200);
  });

  it('draws a bounded number of lines wherever it is scrolled', () => {
    const index = buildLineIndex(text);
    const lineHeight = 19;
    const viewport = 900;
    const overscan = 12;
    const step = 8;
    const most = Math.ceil(viewport / lineHeight) + 2 * overscan + step + 1;
    const total = index.count * lineHeight;
    for (let scrollTop = 0; scrollTop <= total; scrollTop += 12_345) {
      const { first, last } = windowOf({ scrollTop, viewport, lineHeight, count: index.count });
      expect(last - first).toBeLessThanOrEqual(most);
      expect(first).toBeGreaterThanOrEqual(0);
      expect(last).toBeLessThanOrEqual(index.count);
      // Everything in sight is inside the window.
      const top = Math.floor(scrollTop / lineHeight);
      const bottom = Math.min(index.count, Math.ceil((scrollTop + viewport) / lineHeight));
      if (top < index.count) {
        expect(first).toBeLessThanOrEqual(top);
        expect(last).toBeGreaterThanOrEqual(bottom);
      }
    }
    // The very end.
    const end = windowOf({ scrollTop: total - viewport, viewport, lineHeight, count: index.count });
    expect(end.last).toBe(index.count);
    expect(end.last - end.first).toBeLessThanOrEqual(most);
  });

  it('does not move the window for most scroll events', () => {
    const count = 50_000;
    const at = (scrollTop: number) =>
      windowOf({ scrollTop, viewport: 900, lineHeight: 19, count, overscan: 12, step: 8 });
    const windows = new Set<string>();
    // 400 px of scrolling, one pixel at a time: 21 lines pass.
    for (let scrollTop = 19_000; scrollTop < 19_400; scrollTop++) {
      const { first, last } = at(scrollTop);
      windows.add(`${first}:${last}`);
    }
    expect(windows.size).toBeLessThanOrEqual(4);
  });

  it('finds every match up to the cap and says when there are more', () => {
    const started = performance.now();
    const found = findAll(text, 'needle', { cap: 1000 });
    expect(performance.now() - started).toBeLessThan(400);
    expect(found.starts).toHaveLength(1000);
    expect(found.capped).toBe(false);
    expect(found.length).toBe(6);

    const many = findAll(text, 'compute', { cap: 1000 });
    expect(many.starts).toHaveLength(1000);
    expect(many.capped).toBe(true);

    const index = buildLineIndex(text);
    // The 3rd match is on line 150; from the top of line 120 the next one is that one.
    expect(lineOfOffset(index, found.starts[2] as number) + 1).toBe(150);
    expect(firstMatchFrom(found.starts, offsetOf(index, 120))).toBe(2);
    expect(firstMatchFrom(found.starts, text.length)).toBe(1000);
  });

  it('gives the text of picked lines, whole', () => {
    const index = buildLineIndex(text);
    expect(linesText(index, 50, 50)).toBe('// section 1: needle here');
    // In whichever order they were picked.
    expect(linesText(index, 51, 49).split('\n')).toHaveLength(3);
    expect(linesText(index, 49_999, 60_000).split('\n')).toHaveLength(2);
  });

  it('shows only the head of a file with more lines than a view holds', () => {
    const index = buildLineIndex(text);
    const head = headOf(index, 1000);
    expect(head.count).toBe(1000);
    expect(lineText(head, 999)).toBe('// section 20: needle here');
    expect(head.text.endsWith('needle here')).toBe(true);
    expect(headOf(index, 50_000)).toBe(index);
  });
});

describe('line index', () => {
  it('counts a trailing line break as one more, empty, line', () => {
    expect(buildLineIndex('').count).toBe(1);
    expect(buildLineIndex('a').count).toBe(1);
    expect(buildLineIndex('a\n').count).toBe(2);
    expect(lineText(buildLineIndex('a\n'), 1)).toBe('');
    expect(countLines('a\nb\n')).toBe(3);
  });

  it('turns offsets into lines and columns and back', () => {
    const index = buildLineIndex('one\n\nthree\nfour');
    expect(positionOf(index, 0)).toEqual({ line: 1, column: 1 });
    expect(positionOf(index, 3)).toEqual({ line: 1, column: 4 });
    expect(positionOf(index, 4)).toEqual({ line: 2, column: 1 });
    expect(positionOf(index, 7)).toEqual({ line: 3, column: 3 });
    expect(positionOf(index, 999)).toEqual({ line: 4, column: 5 });
    expect(offsetOf(index, 3, 3)).toBe(7);
    expect(offsetOf(index, 2, 40)).toBe(4);
    expect(offsetOf(index, 99)).toBe(11);
    for (let offset = 0; offset <= index.text.length; offset++) {
      const { line, column } = positionOf(index, offset);
      expect(offsetOf(index, line, column)).toBe(offset);
    }
  });
});

describe('find in a file', () => {
  it('ignores case unless asked, and takes the words literally', () => {
    const text = 'Total = total + TOTAL;\nprice (1.5) * a.b\n';
    expect(findAll(text, 'total').starts).toEqual([0, 8, 16]);
    expect(findAll(text, 'total', { matchCase: true }).starts).toEqual([8]);
    expect(findAll(text, '(1.5)').starts).toEqual([29]);
    expect(findAll(text, 'a.b').starts).toEqual([37]);
    expect(findAll(text, '.*').starts).toEqual([]);
    expect(findAll(text, '').starts).toEqual([]);
    expect(findAll(text, '\\').starts).toEqual([]);
  });

  it('marks the matches of a line across its colored runs', () => {
    const index = buildLineIndex('const total = totals.total;\nnone');
    const matches = findAll(index.text, 'total');
    const hits = hitsInLine(index, 0, matches, 1);
    expect(hits).toEqual([
      { from: 6, to: 11, active: false },
      { from: 14, to: 19, active: true },
      { from: 21, to: 26, active: false },
    ]);
    expect(hitsInLine(index, 1, matches, 1)).toEqual([]);

    const tokens = [
      ['const', 'keyword'],
      [' total = ', ''],
      ['totals', 'variable'],
      ['.total;', ''],
    ] as const;
    const runs = paintLine(tokens, hits);
    expect(runs.map((run) => run.text).join('')).toBe('const total = totals.total;');
    expect(runs).toEqual([
      { text: 'const', scope: 'keyword', hit: 0 },
      { text: ' ', scope: '', hit: 0 },
      { text: 'total', scope: '', hit: 1 },
      { text: ' = ', scope: '', hit: 0 },
      { text: 'total', scope: 'variable', hit: 2 },
      { text: 's', scope: 'variable', hit: 0 },
      { text: '.', scope: '', hit: 0 },
      { text: 'total', scope: '', hit: 1 },
      { text: ';', scope: '', hit: 0 },
    ]);
  });

  it('keeps a match whole when it crosses from one run into the next', () => {
    const runs = paintLine(
      [
        ['ab', 'x'],
        ['cd', 'y'],
      ],
      [{ from: 1, to: 3, active: true }],
    );
    expect(runs).toEqual([
      { text: 'a', scope: 'x', hit: 0 },
      { text: 'b', scope: 'x', hit: 2 },
      { text: 'c', scope: 'y', hit: 2 },
      { text: 'd', scope: 'y', hit: 0 },
    ]);
    expect(paintLine([], [])).toEqual([]);
  });
});

describe('go to line', () => {
  it('reads a line, or a line and a column', () => {
    expect(parsePosition('12')).toEqual({ line: 12, column: null });
    expect(parsePosition(' 12:4 ')).toEqual({ line: 12, column: 4 });
    expect(parsePosition('12,4')).toEqual({ line: 12, column: 4 });
    expect(parsePosition('12:0')).toEqual({ line: 12, column: 1 });
    expect(parsePosition('0')).toBeNull();
    expect(parsePosition('')).toBeNull();
    expect(parsePosition('abc')).toBeNull();
    expect(parsePosition('12:')).toBeNull();
    expect(parsePosition('-3')).toBeNull();
  });
});

describe('indentation', () => {
  it('reads what a file indents with', () => {
    expect(detectIndent('a\n\tb\n\t\tc\n')).toBe('\t');
    expect(detectIndent('a\n  b\n    c\n')).toBe('  ');
    expect(detectIndent('a\n    b\n        c\n')).toBe('    ');
    // A comment's one space of alignment is not a level.
    expect(detectIndent('/**\n * note\n */\nfn() {\n    body\n}\n')).toBe('    ');
    expect(detectIndent('flat\ntext\n')).toBe('  ');
    expect(detectIndent('')).toBe('  ');
  });

  it('indents and outdents every line a selection touches, as one replacement', () => {
    const text = 'a\n  b\nc\nd';
    // From inside "a" to inside "c".
    const indent = shiftLines(text, 1, 7, '  ', false);
    expect(text.slice(0, indent.from) + indent.insert + text.slice(indent.to)).toBe(
      '  a\n    b\n  c\nd',
    );
    expect(indent.selectFrom).toBe(3);
    expect(indent.selectTo).toBe(13);

    const outdent = shiftLines('  a\n    b\n\tc\nd', 0, 13, '  ', true);
    expect(outdent.insert).toBe('a\n  b\nc');
    expect(outdent.from).toBe(0);
    expect(outdent.selectFrom).toBe(0);

    // A selection that ends at the start of a line leaves that line alone.
    const upTo = shiftLines('a\nb\nc', 0, 4, '\t', false);
    expect(upTo.insert).toBe('\ta\n\tb');
    expect(upTo.to).toBe(3);

    // Nothing to remove: nothing changes.
    const none = shiftLines('a\nb', 0, 3, '  ', true);
    expect(none.insert).toBe('a\nb');
  });

  it('reads the white space a line starts with', () => {
    expect(leadingSpace('a\n  \tb', 2)).toBe('  \t');
    expect(leadingSpace('a\nb', 2)).toBe('');
  });
});
