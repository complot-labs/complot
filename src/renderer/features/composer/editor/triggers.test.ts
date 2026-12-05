import { describe, expect, it } from 'vitest';
import type { ComposerCommand } from '../types';
import { caret, type EditorState, SLOT } from './doc';
import {
  acceptCommandText,
  acceptMention,
  clearTrigger,
  filterCommands,
  findTrigger,
  sameTrigger,
} from './triggers';

const at = (text: string, offset = text.length): EditorState => ({
  doc: { text, chips: [] },
  sel: caret(offset),
});

describe('the @ trigger', () => {
  it('opens at the start, after a space, a line end, a chip or an opening bracket', () => {
    expect(findTrigger(at('@'))).toEqual({ kind: 'mention', start: 0, query: '' });
    expect(findTrigger(at('see @src/ap'))).toEqual({ kind: 'mention', start: 4, query: 'src/ap' });
    expect(findTrigger(at('a\n@x'))).toEqual({ kind: 'mention', start: 2, query: 'x' });
    expect(findTrigger(at('(@x'))).toEqual({ kind: 'mention', start: 1, query: 'x' });
    expect(
      findTrigger({
        doc: { text: `${SLOT}@x`, chips: [{ kind: 'text', id: 't', text: 'x' }] },
        sel: caret(3),
      }),
    ).toEqual({ kind: 'mention', start: 1, query: 'x' });
  });

  it('does not open inside a word, after a space, or with a selection', () => {
    expect(findTrigger(at('mail@host'))).toBeNull();
    expect(findTrigger(at('@src '))).toBeNull();
    expect(
      findTrigger({ doc: { text: '@src', chips: [] }, sel: { anchor: 1, focus: 4 } }),
    ).toBeNull();
    expect(findTrigger(at(`@${'x'.repeat(200)}`))).toBeNull();
  });

  it('reads the query up to the caret only', () => {
    expect(findTrigger(at('@source', 4))).toEqual({ kind: 'mention', start: 0, query: 'sou' });
  });

  it('becomes the chip of the picked file', () => {
    const start = at('fix @ap now', 7);
    const trigger = findTrigger(start);
    expect(trigger).not.toBeNull();
    if (trigger === null) return;
    const state = acceptMention(start, trigger, {
      path: 'src/app.ts',
      name: 'app.ts',
      folder: false,
    });
    expect(state.doc.text).toBe(`fix ${SLOT} now`);
    expect(state.doc.chips).toMatchObject([
      { kind: 'mention', path: 'src/app.ts', name: 'app.ts' },
    ]);
    expect(state.sel).toEqual(caret(5));
  });
});

describe('the / trigger', () => {
  it('opens only where a line starts, for one word', () => {
    expect(findTrigger(at('/'))).toEqual({ kind: 'command', start: 0, query: '' });
    expect(findTrigger(at('/rev'))).toEqual({ kind: 'command', start: 0, query: 'rev' });
    expect(findTrigger(at('text\n/cl'))).toEqual({ kind: 'command', start: 5, query: 'cl' });
    expect(findTrigger(at('see /rev'))).toBeNull();
    expect(findTrigger(at('/usr/bin'))).toBeNull();
    expect(findTrigger(at('/review now'))).toBeNull();
    expect(findTrigger(at('(/x'))).toBeNull();
  });

  const commands: readonly ComposerCommand[] = [
    { id: 'new', name: 'new', source: 'app', title: 'New thread' },
    { id: 'clear', name: 'clear', source: 'app', title: 'Clear' },
    { id: 'review', name: 'review', source: 'tool' },
    { id: 'review-pr', name: 'review-pr', source: 'tool' },
    { id: 'compact', name: 'compact', source: 'tool' },
  ];

  it('filters as you type, best match first, in the given order otherwise', () => {
    expect(filterCommands(commands, '')).toBe(commands);
    expect(filterCommands(commands, 'c').map((c) => c.id)).toEqual(['clear', 'compact']);
    expect(filterCommands(commands, 'pr').map((c) => c.id)).toEqual(['review-pr']);
    expect(filterCommands(commands, 'RE').map((c) => c.id)).toEqual(['review', 'review-pr']);
    expect(filterCommands(commands, 'thread').map((c) => c.id)).toEqual(['new']);
    expect(filterCommands(commands, 'zzz')).toEqual([]);
  });

  it("writes a tool's command out as text and takes an app command's trigger away", () => {
    const start = at('/rev');
    const trigger = findTrigger(start);
    if (trigger === null) throw new Error('no trigger');
    const tool = commands[2] as ComposerCommand;
    expect(acceptCommandText(start, trigger, tool)).toEqual(at('/review '));
    expect(clearTrigger(start, trigger)).toEqual(at(''));
  });
});

describe('the same trigger', () => {
  it('is told from a moved one', () => {
    const a = findTrigger(at('@ab'));
    expect(sameTrigger(a, findTrigger(at('@ab')))).toBe(true);
    expect(sameTrigger(a, findTrigger(at('@abc')))).toBe(false);
    expect(sameTrigger(a, null)).toBe(false);
    expect(sameTrigger(null, null)).toBe(true);
  });
});
