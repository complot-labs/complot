import { describe, expect, it } from 'vitest';
import { holds, type UndoRecord, undoNote, undoneTurns } from './undos';

let at = 0;
const record = (
  id: string,
  turns: string[],
  paths: string[],
  reverses: string | null = null,
): UndoRecord => ({ id, threadId: 't', turns, kept: `refs/${id}`, paths, reverses, at: ++at });

describe('what stands undone', () => {
  it('follows undos, their redos, and the undo of a redo', () => {
    const first = record('u1', ['b'], ['b.txt']);
    const since = record('u2', ['a', 'b', 'c'], ['a.txt', 'b.txt']);
    expect([...undoneTurns([first, since])]).toEqual([
      ['b', 'u2'],
      ['a', 'u2'],
      ['c', 'u2'],
    ]);
    // Putting back the wide one leaves the earlier, narrower one standing.
    const back = record('r1', since.turns as string[], ['a.txt', 'b.txt'], 'u2');
    expect([...undoneTurns([first, since, back])]).toEqual([['b', 'u1']]);
    expect(holds([first, since, back], 'u2')).toBe(false);
    // And undoing that redo stands the wide one up again.
    const again = record('r2', since.turns as string[], ['a.txt'], 'r1');
    expect(undoneTurns([first, since, back, again]).get('a')).toBe('u2');
    expect(holds([first, since, back, again], 'r1')).toBe(false);
  });
});

describe('what the tool hears', () => {
  it('names the files that went back, once each, and counts a long list', () => {
    const undo = record('u1', ['a'], ['b.txt', 'a.txt']);
    expect(undoNote([undo], [undo])).toBe(
      '(From the app: the person undid changes of yours: a.txt, b.txt went back to how they were before them. Read them again before you edit them.)',
    );
    const wide = record(
      'u2',
      ['a'],
      Array.from({ length: 32 }, (_, index) => `f${String(index).padStart(2, '0')}`),
    );
    expect(undoNote([wide], [wide])).toContain('f29 and 2 more went back');
  });

  it('says nothing of what was undone and put back between two messages', () => {
    const undo = record('u1', ['a'], ['a.txt', 'b.txt']);
    const back = record('r1', ['a'], ['a.txt', 'b.txt'], 'u1');
    expect(undoNote([undo, back], [undo, back])).toBeNull();
    // Heard of the undo already: it hears of the redo.
    expect(undoNote([back], [undo, back])).toContain(
      'put these files back with your changes: a.txt',
    );
  });
});
