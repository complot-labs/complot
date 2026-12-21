import { describe, expect, it } from 'vitest';
import { cutQuote, type SelectionAttachment, selectionText } from './line-notes';

const base: SelectionAttachment = {
  kind: 'selection',
  path: 'src/a.ts',
  startLine: 11,
  endLine: 12,
  text: '-const total = price * count;\n+const total = price * quantity;',
  note: 'Use a constant',
};

describe('the text a tool receives for a note', () => {
  it('says the place, quotes the lines in a fence, then the note', () => {
    expect(selectionText(base)).toBe(
      [
        'src/a.ts:11-12',
        '```',
        '-const total = price * count;',
        '+const total = price * quantity;',
        '```',
        'Note: Use a constant',
      ].join('\n'),
    );
  });

  it('names one line by itself and leaves out an empty note', () => {
    const text = selectionText({ ...base, startLine: 7, endLine: 7, text: 'x', note: '  ' });
    expect(text).toBe('src/a.ts:7\n```\nx\n```');
    expect(selectionText({ ...base, note: null })).not.toContain('Note:');
  });

  it('says when the lines are the ones a change removed', () => {
    const text = selectionText({
      ...base,
      text: '-gone();',
      on: 'removed',
      startLine: 4,
      endLine: 4,
    });
    expect(text.split('\n')[0]).toBe('src/a.ts:4 (removed lines)');
    expect(text).toContain('-gone();');
  });

  it('names only the file for a note on the file as a whole', () => {
    expect(selectionText({ ...base, path: 'logo.png', text: '', on: 'file' })).toBe(
      'logo.png\nNote: Use a constant',
    );
  });

  it('opens a fence the quote cannot close', () => {
    const text = selectionText({ ...base, text: 'const fence = "```";', note: null });
    expect(text).toBe('src/a.ts:11-12\n````\nconst fence = "```";\n````');
  });

  it('cuts a long quote in its middle and keeps the whole note', () => {
    const lines = Array.from({ length: 200 }, (_, index) => `line ${index + 1}`);
    const note = 'n'.repeat(5000);
    const text = selectionText({ ...base, text: lines.join('\n'), note });
    expect(text).toContain('line 1\n');
    expect(text).toContain('line 200\n');
    expect(text).toContain('… 171 more lines …');
    expect(text).not.toContain('line 100\n');
    expect(text.endsWith(`Note: ${note}`)).toBe(true);
  });
});

describe('cutting a quote', () => {
  it('leaves a short quote as it is', () => {
    expect(cutQuote('a\nb\nc')).toBe('a\nb\nc');
  });

  it('keeps the first and the last lines around one line that counts the rest', () => {
    const text = Array.from({ length: 12 }, (_, index) => `${index + 1}`).join('\n');
    expect(cutQuote(text, 6).split('\n')).toEqual(['1', '2', '3', '4', '… 7 more lines …', '12']);
  });

  it('cuts a very long line in its middle, keeping both ends', () => {
    const line = `${'a'.repeat(300)}${'z'.repeat(300)}`;
    const cut = cutQuote(line, 30, 40);
    expect(cut.length).toBeLessThanOrEqual(40);
    expect(cut.startsWith('aaaa')).toBe(true);
    expect(cut.endsWith('zzzz')).toBe(true);
    expect(cut).toContain(' … ');
  });
});
