import { describe, expect, it } from 'vitest';
import type { Item, ToolCall } from '../../shared/sessions';
import { limitsStrings } from './strings';
import { buildTranscript, CARRY_BUDGET } from './transcript';

const words = limitsStrings.en;
let seq = 0;
const base = (turnId: string | null) => ({ id: `i${++seq}`, seq, turnId, at: seq });

const user = (turnId: string, text: string, extra: Partial<Extract<Item, { kind: 'user' }>> = {}) =>
  ({ ...base(turnId), kind: 'user', text, attachments: [], ...extra }) as Item;
const answer = (turnId: string, text: string) =>
  ({ ...base(turnId), kind: 'text', text, streaming: false }) as Item;
const tool = (turnId: string, call: Partial<ToolCall>) =>
  ({
    ...base(turnId),
    kind: 'tool',
    tool: {
      name: 'Bash',
      category: 'command',
      title: '',
      status: 'done',
      detail: null,
      startedAt: 0,
      endedAt: 0,
      parentItemId: null,
      ...call,
    },
  }) as Item;

describe('the conversation a new session hears', () => {
  it('is nothing when nothing was said', () => {
    expect(buildTranscript({ items: [], words, intro: 'Hi' })).toBeNull();
  });

  it('keeps every exchange in order, its steps one line each, earlier files named', () => {
    const text = buildTranscript({
      words,
      intro: words.carryIntro('Demo'),
      items: [
        user('t1', 'Fix the totals in the report', {
          attachments: [{ kind: 'image', path: 'C:/x/shot.png', name: 'shot.png' }],
        }),
        tool('t1', {
          detail: { type: 'edit', path: 'report.ts', added: 3, removed: 1, patch: null },
        }),
        tool('t1', {
          detail: {
            type: 'command',
            command: 'pnpm test',
            cwd: null,
            output: '',
            truncated: false,
            exitCode: 0,
          },
        }),
        tool('t1', { name: 'send_message', title: 'Atlas', detail: null, status: 'failed' }),
        answer('t1', 'The totals add up now.'),
        {
          ...base(null),
          kind: 'notice',
          notice: { level: 'info', code: 'x', text: 'Noise', resetsAt: null },
        } as Item,
        user('t2', 'wrapped for the model', {
          origin: { kind: 'routine', routineId: 'r', name: 'Morning', said: 'Check the inbox' },
        }),
        answer('t2', 'Nothing new.'),
      ],
    }) as string;
    expect(text.startsWith('You continue this conversation. Until now it ran on Demo')).toBe(true);
    const order = [
      'Fix the totals in the report',
      'shot.png',
      '- Edited report.ts (+3 −1)',
      '- Ran `pnpm test`',
      '- send_message: Atlas (failed)',
      'The totals add up now.',
      '### Routine “Morning”',
      'Check the inbox',
      'Nothing new.',
      'do not redo it',
    ].map((part) => text.indexOf(part));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).not.toContain('Noise');
    expect(text).not.toContain('wrapped for the model');
    // Files were edited: the next tool looks at them before it goes on.
    expect(text).toContain(words.briefCheck);
  });

  it('shortens older exchanges first, then leaves them out; the last ones stay whole', () => {
    const items: Item[] = [];
    for (let i = 0; i < 60; i++) {
      items.push(user(`t${i}`, `Question ${i} ${'q'.repeat(900)}`));
      items.push(answer(`t${i}`, `Answer ${i} ${'a'.repeat(900)}`));
    }
    const text = buildTranscript({ items, words, intro: 'Intro' }) as string;
    expect(text.length).toBeLessThanOrEqual(CARRY_BUDGET);
    expect(text).toMatch(/\d+ earlier exchanges are left out here\./);
    expect(text).not.toContain('Question 0 ');
    // The last two exchanges whole; the one before them shortened.
    expect(text).toContain(`Answer 59 ${'a'.repeat(900)}`);
    expect(text).toContain(`Question 58 ${'q'.repeat(900)}`);
    expect(text).not.toContain(`Answer 57 ${'a'.repeat(900)}`);
    expect(text).toContain('Answer 57 ');
  });
});
