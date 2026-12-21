import { describe, expect, it } from 'vitest';
import type { ComposerChip, FileChip, ImageChip, MentionChip, TextChip } from '../types';
import {
  attachmentCount,
  caret,
  chipAt,
  chipOffset,
  cleanText,
  deleteBackward,
  deleteForward,
  type EditorState,
  EMPTY_STATE,
  expandChip,
  FOLD_ABOVE,
  fromDraft,
  insertChips,
  isBlankDoc,
  joinAttached,
  nextBoundary,
  pastedDoc,
  plainText,
  prevBoundary,
  removeChip,
  replaceRange,
  replaceSelection,
  SLOT,
  selectedChips,
  sliceDoc,
  splitAttached,
  textDoc,
  toDraft,
  toMessage,
  typeText,
} from './doc';

const mention = (id: string, path = 'src/app.ts'): MentionChip => ({
  kind: 'mention',
  id,
  path,
  name: path.split('/').at(-1) ?? path,
  folder: false,
});
const file = (id: string, path = 'C:/work/notes.md'): FileChip => ({
  kind: 'file',
  id,
  path,
  name: path.split('/').at(-1) ?? path,
  folder: false,
});
const image = (id: string, path = 'C:/data/shot.png'): ImageChip => ({
  kind: 'image',
  id,
  path,
  name: 'shot.png',
  thumb: null,
});
const folded = (id: string, text: string): TextChip => ({ kind: 'text', id, text });

function at(text: string, chips: readonly ComposerChip[] = [], offset = text.length): EditorState {
  return { doc: { text, chips }, sel: caret(offset) };
}

describe('text', () => {
  it('enters with one kind of line end and without the reserved characters', () => {
    const odd = `a\r\nb\rc${String.fromCharCode(0x2028)}d${SLOT}e${String.fromCharCode(0)}f`;
    expect(cleanText(odd)).toBe('a\nb\nc\ndef');
  });

  it('is typed at the caret and over a selection', () => {
    let state = typeText(EMPTY_STATE, 'hello');
    expect(state).toEqual(at('hello'));
    state = typeText({ doc: state.doc, sel: { anchor: 5, focus: 1 } }, 'i');
    expect(state).toEqual(at('hi'));
  });

  it('keeps the chip list untouched while only text changes', () => {
    const chips = [mention('m1')];
    const before = at(`see ${SLOT} `, chips);
    const after = typeText(before, 'now');
    expect(after.doc.text).toBe(`see ${SLOT} now`);
    expect(after.doc.chips).toBe(chips);
  });
});

describe('chips', () => {
  it('are inserted as one position, set off by spaces', () => {
    const state = insertChips(at('look at'), [mention('m1')]);
    expect(state.doc.text).toBe(`look at ${SLOT} `);
    expect(state.doc.chips.map((chip) => chip.id)).toEqual(['m1']);
    expect(state.sel).toEqual(caret(state.doc.text.length));
  });

  it('need no space after an opening bracket or at the start', () => {
    expect(insertChips(at('('), [mention('m1')]).doc.text).toBe(`(${SLOT} `);
    expect(insertChips(EMPTY_STATE, [mention('m1')]).doc.text).toBe(`${SLOT} `);
    expect(insertChips(at('a b', [], 2), [mention('m1')]).doc.text).toBe(`a ${SLOT} b`);
  });

  it('go in together, in order, between the chips already there', () => {
    const start = at(`${SLOT} and ${SLOT}`, [mention('a'), mention('b')], 5);
    const state = insertChips(start, [file('x'), image('y')]);
    expect(state.doc.chips.map((chip) => chip.id)).toEqual(['a', 'x', 'y', 'b']);
    expect(state.doc.text).toBe(`${SLOT} and${SLOT} ${SLOT} ${SLOT}`.replace('and', 'and '));
  });

  it('are deleted as a unit by Backspace and Delete', () => {
    const chips = [mention('m1')];
    const back = deleteBackward(at(`a${SLOT}b`, chips, 2));
    expect(back.doc).toEqual({ text: 'ab', chips: [] });
    expect(back.sel).toEqual(caret(1));
    const forward = deleteForward(at(`a${SLOT}b`, chips, 1));
    expect(forward.doc).toEqual({ text: 'ab', chips: [] });
    expect(forward.sel).toEqual(caret(1));
  });

  it('leave with a selection that covers them, whole', () => {
    const start: EditorState = {
      doc: { text: `one ${SLOT} two ${SLOT} three`, chips: [mention('a'), file('b')] },
      sel: { anchor: 2, focus: 7 },
    };
    expect(selectedChips(start)).toEqual(['a']);
    const state = replaceSelection(start, textDoc('-'));
    expect(state.doc.text).toBe(`on-wo ${SLOT} three`);
    expect(state.doc.chips.map((chip) => chip.id)).toEqual(['b']);
  });

  it('are found by offset and by id', () => {
    const doc = { text: `${SLOT} x ${SLOT}`, chips: [mention('a'), file('b')] };
    expect(chipOffset(doc, 'a')).toBe(0);
    expect(chipOffset(doc, 'b')).toBe(4);
    expect(chipOffset(doc, 'nope')).toBe(-1);
    expect(chipAt(doc, 4)?.id).toBe('b');
    expect(chipAt(doc, 1)).toBeNull();
  });

  it('are removed together with the space that set them off', () => {
    const state = removeChip(at(`see ${SLOT} now`, [mention('a')]), 'a');
    expect(state.doc).toEqual({ text: 'see now', chips: [] });
    expect(state.sel).toEqual(caret(4));
    const tight = removeChip(at(`(${SLOT})`, [mention('a')]), 'a');
    expect(tight.doc.text).toBe('()');
    expect(removeChip(at('plain'), 'a').doc.text).toBe('plain');
  });

  it('slice with the text between two offsets', () => {
    const doc = { text: `a ${SLOT} b ${SLOT} c`, chips: [mention('a'), file('b')] };
    expect(sliceDoc(doc, 3, 9)).toEqual({ text: ` b ${SLOT} c`, chips: [file('b')] });
    expect(sliceDoc(doc, 0, 2).chips).toEqual([]);
    expect(replaceRange(doc, 0, 4).chips).toEqual([file('b')]);
  });
});

describe('deleting', () => {
  it('takes a whole grapheme, not half of one', () => {
    const family = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}';
    const flag = '\u{1F1EA}\u{1F1F8}';
    const accent = 'e\u0301';
    for (const cluster of [family, flag, accent]) {
      const text = `a${cluster}b`;
      expect(prevBoundary(text, 1 + cluster.length), cluster).toBe(1);
      expect(nextBoundary(text, 1), cluster).toBe(1 + cluster.length);
      expect(deleteBackward(at(text, [], 1 + cluster.length)).doc.text).toBe('ab');
      expect(deleteForward(at(text, [], 1)).doc.text).toBe('ab');
    }
  });

  it('by word stops at chips, line ends and marks', () => {
    expect(deleteBackward(at('one two  '), 'word').doc.text).toBe('one ');
    expect(deleteBackward(at('one, two'), 'word').doc.text).toBe('one, ');
    expect(deleteBackward(at('one...'), 'word').doc.text).toBe('one');
    expect(deleteBackward(at(`a ${SLOT}`, [mention('a')]), 'word').doc).toEqual({
      text: 'a ',
      chips: [],
    });
    expect(deleteBackward(at('one\ntwo'), 'word').doc.text).toBe('one\n');
    expect(deleteBackward(at('one\n'), 'word').doc.text).toBe('one');
    expect(deleteForward(at('one two', [], 0), 'word').doc.text).toBe(' two');
    expect(deleteForward(at('one two', [], 3), 'word').doc.text).toBe('one');
  });

  it('by line stops at the line', () => {
    expect(deleteBackward(at('one\ntwo words'), 'line').doc.text).toBe('one\n');
    expect(deleteForward(at('one two\nthree', [], 4), 'line').doc.text).toBe('one \nthree');
  });

  it('does nothing at the edges', () => {
    const start = at('ab', [], 0);
    expect(deleteBackward(start)).toBe(start);
    const end = at('ab');
    expect(deleteForward(end)).toBe(end);
  });
});

describe('a long paste', () => {
  it('stays text up to the limit and folds into one chip above it', () => {
    expect(pastedDoc('x'.repeat(FOLD_ABOVE)).chips).toHaveLength(0);
    const big = pastedDoc('x'.repeat(FOLD_ABOVE + 1));
    expect(big.text).toBe(SLOT);
    expect(big.chips).toHaveLength(1);
    expect(big.chips[0]).toMatchObject({ kind: 'text', text: 'x'.repeat(FOLD_ABOVE + 1) });
  });

  it('expands back into the text it holds', () => {
    const state = expandChip(at(`a ${SLOT} b`, [folded('t', 'line one\nline two')], 0), 't');
    expect(state.doc).toEqual({ text: 'a line one\nline two b', chips: [] });
    expect(state.sel).toEqual(caret(19));
  });

  it('only a folded paste expands', () => {
    const start = at(`${SLOT}`, [mention('m')]);
    expect(expandChip(start, 'm')).toBe(start);
    expect(expandChip(start, 'missing')).toBe(start);
  });
});

describe('what is sent', () => {
  it('writes mentions and folded pastes into the text and attaches files and pictures once', () => {
    const doc = {
      text: `\n  \nFix ${SLOT} using ${SLOT} and ${SLOT}, see ${SLOT}\n${SLOT}  \n`,
      chips: [
        mention('m', 'src/app.ts'),
        file('f', 'C:/work/notes.md'),
        image('i'),
        file('f2', 'C:/work/notes.md'),
        folded('t', 'long text'),
      ],
    };
    expect(toMessage(doc)).toEqual({
      text: 'Fix @src/app.ts using notes.md and shot.png, see notes.md\nlong text',
      attachments: [
        { kind: 'file', path: 'C:/work/notes.md', name: 'notes.md' },
        { kind: 'image', path: 'C:/data/shot.png', name: 'shot.png' },
      ],
    });
    expect(attachmentCount(doc)).toBe(3);
  });

  it('keeps indentation and inner blank lines', () => {
    expect(toMessage(textDoc('  indented\n\n  more  ')).text).toBe('  indented\n\n  more');
  });

  it('sends notes as their lines, and their places only among the words', () => {
    const selection = (line: number) =>
      ({
        kind: 'selection',
        path: 'src/cart.ts',
        startLine: line,
        endLine: line,
        text: 'let sum = 0;',
        note: 'Start from the first line.',
      }) as const;
    const note = (id: string, line: number): ComposerChip => ({
      kind: 'note',
      id,
      selection: selection(line),
    });
    // Added to the message, then written after: the cards say where they point.
    const added = {
      text: `${SLOT} ${SLOT} Please handle these.`,
      chips: [note('a', 3), note('b', 9)],
    };
    expect(toMessage(added)).toEqual({
      text: 'Please handle these.',
      attachments: [selection(3), selection(9)],
    });
    // Nothing but notes: no words at all.
    expect(toMessage({ text: `${SLOT}\n${SLOT} `, chips: [note('a', 3), note('b', 9)] }).text).toBe(
      '',
    );
    // A place after the first words stays: they may refer to it.
    expect(
      toMessage({ text: `Do ${SLOT} like ${SLOT}`, chips: [note('a', 3), note('b', 9)] }).text,
    ).toBe('Do cart.ts:3 like cart.ts:9');
    expect(toMessage({ text: `See these: ${SLOT}`, chips: [note('a', 3)] }).text).toBe(
      'See these: cart.ts:3',
    );
    // Leading white space before other chips is not touched.
    expect(toMessage({ text: `  ${SLOT} x`, chips: [mention('m')] }).text).toBe('  @src/app.ts x');
  });

  it('is nothing when there is only white space', () => {
    expect(isBlankDoc(textDoc(' \n\t'))).toBe(true);
    expect(isBlankDoc({ text: SLOT, chips: [image('i')] })).toBe(false);
    expect(plainText({ text: `a${SLOT}`, chips: [] })).toBe('a');
  });
});

describe('files and pictures stand in a row above the text', () => {
  it('leave the text with the space that set each off, and keep their order', () => {
    const doc = {
      text: `look ${SLOT} at ${SLOT} and ${SLOT} please`,
      chips: [image('i'), mention('m'), file('f')],
    };
    const { doc: text, attached } = splitAttached(doc);
    expect(text).toEqual({ text: `look at ${SLOT} and please`, chips: [mention('m')] });
    expect(attached.map((chip) => chip.id)).toEqual(['i', 'f']);
  });

  it('leave a text that holds none as it is', () => {
    const doc = { text: `see ${SLOT}`, chips: [mention('m')] };
    expect(splitAttached(doc).doc).toBe(doc);
    expect(splitAttached(doc).attached).toEqual([]);
  });

  it('go back to the start of the text for a draft and a send, and come out again whole', () => {
    const chips = [image('i'), file('f')];
    const joined = joinAttached(chips, textDoc('what is this'));
    expect(joined).toEqual({ text: `${SLOT} ${SLOT} what is this`, chips });
    expect(toMessage(joined)).toEqual({
      text: 'shot.png notes.md what is this',
      attachments: [
        { kind: 'image', path: 'C:/data/shot.png', name: 'shot.png' },
        { kind: 'file', path: 'C:/work/notes.md', name: 'notes.md' },
      ],
    });
    expect(splitAttached(joined)).toEqual({ doc: textDoc('what is this'), attached: chips });
    // Pictures alone: the text is empty again, and the message is not.
    const alone = joinAttached([image('i')], textDoc(''));
    expect(isBlankDoc(alone)).toBe(false);
    expect(splitAttached(alone).doc).toEqual(textDoc(''));
    expect(joinAttached([], textDoc('x'))).toEqual(textDoc('x'));
  });
});

describe('drafts', () => {
  it('round trip, chips included', () => {
    const doc = { text: `see ${SLOT} and ${SLOT}`, chips: [mention('m'), image('i')] };
    const saved: unknown = JSON.parse(JSON.stringify(toDraft(doc)));
    expect(fromDraft(saved as ReturnType<typeof toDraft>)).toEqual(doc);
  });

  it('open even when slots and chips disagree', () => {
    expect(fromDraft({ text: `a${SLOT}b${SLOT}`, chips: [mention('m')] })).toEqual({
      text: `a${SLOT}b`,
      chips: [mention('m')],
    });
    expect(fromDraft({ text: 'ab', chips: [mention('m')] })).toEqual({ text: 'ab', chips: [] });
    expect(fromDraft(null)).toEqual({ text: '', chips: [] });
  });
});
