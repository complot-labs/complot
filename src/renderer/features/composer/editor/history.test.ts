import { describe, expect, it } from 'vitest';
import { caret, type EditorState, textDoc } from './doc';
import { EMPTY_HISTORY, GROUP_MS, HISTORY_LIMIT, redo, remember, undo } from './history';

const s = (text: string): EditorState => ({ doc: textDoc(text), sel: caret(text.length) });

describe('undo and redo', () => {
  it('take back a run of typing as one step', () => {
    let history = EMPTY_HISTORY;
    history = remember(history, s(''), 'type', 0);
    history = remember(history, s('h'), 'type', 100);
    history = remember(history, s('he'), 'type', 200);
    expect(history.past).toHaveLength(1);
    const step = undo(history, s('hey'));
    expect(step?.state).toEqual(s(''));
    expect(redo(step?.history ?? EMPTY_HISTORY, s(''))?.state).toEqual(s('hey'));
  });

  it('start a new step after a pause, a change of kind, or anything that is not typing', () => {
    let history = remember(EMPTY_HISTORY, s(''), 'type', 0);
    history = remember(history, s('a'), 'type', GROUP_MS + 1);
    expect(history.past).toHaveLength(2);
    history = remember(history, s('ab'), 'delete', GROUP_MS + 2);
    expect(history.past).toHaveLength(3);
    history = remember(history, s('a'), 'other', GROUP_MS + 3);
    history = remember(history, s('a!'), 'other', GROUP_MS + 4);
    expect(history.past).toHaveLength(5);
  });

  it('forget the redo steps once something new is typed', () => {
    const history = remember(EMPTY_HISTORY, s(''), 'type', 0);
    const undone = undo(history, s('abc'));
    expect(undone?.history.future).toHaveLength(1);
    const typed = remember(undone?.history ?? EMPTY_HISTORY, s(''), 'type', 10);
    expect(typed.future).toHaveLength(0);
    expect(redo(typed, s('x'))).toBeNull();
  });

  it('have nothing to give at either end', () => {
    expect(undo(EMPTY_HISTORY, s('a'))).toBeNull();
    expect(redo(EMPTY_HISTORY, s('a'))).toBeNull();
  });

  it('keep a bounded number of steps', () => {
    let history = EMPTY_HISTORY;
    for (let n = 0; n < HISTORY_LIMIT + 20; n++) history = remember(history, s(`${n}`), 'other', n);
    expect(history.past).toHaveLength(HISTORY_LIMIT);
    expect(history.past[0]).toEqual(s('20'));
  });
});
