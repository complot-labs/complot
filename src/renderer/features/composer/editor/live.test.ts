import { describe, expect, it } from 'vitest';
import { caret, type EditorState, textDoc } from './doc';
import { commitLive, dropLive, followLive, showLive, spaced } from './live';

function at(text: string, offset = text.length): EditorState {
  return { doc: textDoc(text), sel: caret(offset) };
}

describe('words being heard', () => {
  it('appear at the caret, set off from the words around them', () => {
    const first = showLive(at('Fix the'), null, 'login page');
    expect(first.state.doc.text).toBe('Fix the login page');
    expect(first.live).toMatchObject({ start: 7, end: 18 });
    expect(first.state.sel).toEqual(caret(18));

    const more = showLive(first.state, first.live, 'login page today');
    expect(more.state.doc.text).toBe('Fix the login page today');
    expect(more.live.end).toBe(24);
    expect(more.state.sel).toEqual(caret(24));
  });

  it('take the place of a selection, which comes back if the take is dropped', () => {
    const state: EditorState = { doc: textDoc('say hello there'), sel: { anchor: 4, focus: 9 } };
    const shown = showLive(state, null, 'goodbye');
    expect(shown.state.doc.text).toBe('say goodbye there');
    expect(dropLive(shown.state, shown.live).doc.text).toBe('say hello there');
  });

  it('are replaced by the final text, spaced the same way', () => {
    const shown = showLive(at('Hi.'), null, 'this is a');
    const done = commitLive(shown.state, shown.live, 'This is a test.');
    expect(done.doc.text).toBe('Hi. This is a test.');
    expect(done.sel).toEqual(caret(done.doc.text.length));
  });

  it('stay where they are while the person types elsewhere', () => {
    const shown = showLive(at('one  two', 4), null, 'spoken');
    expect(shown.state.doc.text).toBe('one spoken two');
    const live = shown.live;
    // Typed before them: they move along.
    const before = followLive(shown.state.doc.text, `>${shown.state.doc.text}`, live);
    expect(before).toMatchObject({ start: live.start + 1, end: live.end + 1 });
    // Typed after them, or right before them: same.
    expect(followLive('one spoken two', 'one spoken two!', live)).toEqual(live);
    expect(followLive('one spoken two', 'one sspoken two', live)).toMatchObject({
      start: live.start + 1,
    });
    // Typed into them: they are the person's text now.
    expect(followLive('one spoken two', 'one spoXken two', live)).toBeNull();
  });

  it('need no space next to an opener, a closing mark or the edge', () => {
    expect(spaced('(', 1, 1, 'note')).toBe('note');
    expect(spaced('word.', 4, 4, 'end')).toBe(' end');
    expect(spaced('', 0, 0, '  padded  ')).toBe('padded');
    expect(spaced('abc', 3, 3, '   ')).toBe('');
  });
});
