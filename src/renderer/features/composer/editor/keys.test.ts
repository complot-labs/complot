import { describe, expect, it } from 'vitest';
import { type KeyContext, type KeyInput, keyIntent, recallStep, stepIndex } from './keys';

const key = (name: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  key: name,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  isComposing: false,
  ...mods,
});
const base: KeyContext = {
  sendKey: 'enter',
  empty: false,
  menuOpen: false,
  recalling: false,
  caretOnFirstLine: true,
  caretOnLastLine: true,
  foldedSelected: false,
};

describe('Enter', () => {
  it('sends and Shift+Enter breaks the line', () => {
    expect(keyIntent(key('Enter'), base)).toBe('send');
    expect(keyIntent(key('Enter', { shiftKey: true }), base)).toBe('newline');
  });

  it('swaps with the setting, and Ctrl+Enter sends either way', () => {
    const swapped: KeyContext = { ...base, sendKey: 'shiftEnter' };
    expect(keyIntent(key('Enter'), swapped)).toBe('newline');
    expect(keyIntent(key('Enter', { shiftKey: true }), swapped)).toBe('send');
    expect(keyIntent(key('Enter', { ctrlKey: true }), swapped)).toBe('send');
    expect(keyIntent(key('Enter', { metaKey: true }), base)).toBe('send');
    expect(keyIntent(key('Enter', { altKey: true }), base)).toBeNull();
  });

  it('never sends while an input method is composing', () => {
    expect(keyIntent(key('Enter', { isComposing: true }), base)).toBeNull();
    expect(keyIntent(key('Enter', { keyCode: 229 }), base)).toBeNull();
    expect(keyIntent(key('Process', { keyCode: 229 }), { ...base, menuOpen: true })).toBeNull();
  });

  it('expands a folded paste that is the whole selection', () => {
    const picked: KeyContext = { ...base, foldedSelected: true };
    expect(keyIntent(key('Enter'), picked)).toBe('expand');
    expect(keyIntent(key('Enter', { ctrlKey: true }), picked)).toBe('send');
  });
});

describe('with a menu open', () => {
  const open: KeyContext = { ...base, menuOpen: true };

  it('the arrows move, Enter and Tab accept, Escape closes', () => {
    expect(keyIntent(key('ArrowDown'), open)).toBe('menuNext');
    expect(keyIntent(key('ArrowUp'), open)).toBe('menuPrev');
    expect(keyIntent(key('Enter'), open)).toBe('menuAccept');
    expect(keyIntent(key('Tab'), open)).toBe('menuAccept');
    expect(keyIntent(key('Escape'), open)).toBe('menuClose');
  });

  it('Shift+Enter still breaks the line and Ctrl+Enter still sends', () => {
    expect(keyIntent(key('Enter', { shiftKey: true }), open)).toBe('newline');
    expect(keyIntent(key('Enter', { ctrlKey: true }), open)).toBe('send');
  });
});

describe('the other keys', () => {
  it('Escape leaves the editor', () => {
    expect(keyIntent(key('Escape'), base)).toBe('blur');
    expect(keyIntent(key('Escape', { shiftKey: true }), base)).toBeNull();
  });

  it('Up in an empty editor brings back the previous message', () => {
    expect(keyIntent(key('ArrowUp'), base)).toBeNull();
    expect(keyIntent(key('ArrowUp'), { ...base, empty: true })).toBe('recallPrev');
    expect(keyIntent(key('ArrowUp', { shiftKey: true }), { ...base, empty: true })).toBeNull();
  });

  it('Up and Down walk the earlier messages only from the edge lines', () => {
    const walking: KeyContext = { ...base, recalling: true };
    expect(keyIntent(key('ArrowUp'), walking)).toBe('recallPrev');
    expect(keyIntent(key('ArrowDown'), walking)).toBe('recallNext');
    expect(keyIntent(key('ArrowUp'), { ...walking, caretOnFirstLine: false })).toBeNull();
    expect(keyIntent(key('ArrowDown'), { ...walking, caretOnLastLine: false })).toBeNull();
    expect(keyIntent(key('ArrowDown'), base)).toBeNull();
  });

  it('undo and redo', () => {
    expect(keyIntent(key('z', { ctrlKey: true }), base)).toBe('undo');
    expect(keyIntent(key('Z', { ctrlKey: true, shiftKey: true }), base)).toBe('redo');
    expect(keyIntent(key('y', { ctrlKey: true }), base)).toBe('redo');
    expect(keyIntent(key('z'), base)).toBeNull();
    expect(keyIntent(key('z', { ctrlKey: true, altKey: true }), base)).toBeNull();
  });

  it('everything else is left alone', () => {
    expect(keyIntent(key('a'), base)).toBeNull();
    expect(keyIntent(key('Tab'), base)).toBeNull();
    expect(keyIntent(key('ArrowLeft'), base)).toBeNull();
  });
});

describe('stepping', () => {
  it('wraps a menu at both ends', () => {
    expect(stepIndex(0, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(0);
    expect(stepIndex(0, 1, 0)).toBe(-1);
  });

  it('walks back through earlier messages and forward to the draft', () => {
    expect(recallStep(-1, 'prev', 2)).toBe(0);
    expect(recallStep(0, 'prev', 2)).toBe(1);
    expect(recallStep(1, 'prev', 2)).toBe(1);
    expect(recallStep(1, 'next', 2)).toBe(0);
    expect(recallStep(0, 'next', 2)).toBe(-1);
    expect(recallStep(-1, 'next', 2)).toBe(-1);
  });
});
