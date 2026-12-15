import { describe, expect, it } from 'vitest';
import { cleanEarlier, SESSION_ID, toMillis } from './earlier';

describe('earlier sessions', () => {
  it('reads seconds, milliseconds and dates in words as milliseconds', () => {
    expect(toMillis(1_765_000_000)).toBe(1_765_000_000_000);
    expect(toMillis(1_765_000_000_123)).toBe(1_765_000_000_123);
    expect(toMillis('2026-12-15T10:00:00Z')).toBe(Date.parse('2026-12-15T10:00:00Z'));
    expect(toMillis('soon')).toBeNull();
    expect(toMillis(0)).toBeNull();
    expect(toMillis(null)).toBeNull();
  });

  it('never takes an id the command line would read as an option', () => {
    expect(SESSION_ID.test('3f1c2a9e-0b7d-4c55-9a51-2f6b0c1d9e8a')).toBe(true);
    expect(SESSION_ID.test('ses_dbaeb8ee6ffeemLlZR6ikU2Pp1')).toBe(true);
    expect(SESSION_ID.test('--dangerously-skip-permissions')).toBe(false);
    expect(SESSION_ID.test('a b')).toBe(false);
    expect(SESSION_ID.test('')).toBe(false);
  });

  it('keeps what can be continued, newest first, none a thread holds, none twice', () => {
    const list = cleanEarlier(
      [
        { id: 'old', title: '  first\n line ', updatedAt: 1_000 },
        { id: 'held', title: 'mine', updatedAt: 5_000 },
        { id: 'new', title: '', updatedAt: 9_000 },
        { id: 'new', title: 'again', updatedAt: 9_500 },
        { id: '-x', title: 'option', updatedAt: 9_900 },
        { id: 'timeless', title: 'when?', updatedAt: null },
      ],
      new Set(['held']),
    );
    expect(list).toEqual([
      { id: 'new', title: null, updatedAt: 9_000_000 },
      { id: 'old', title: 'first line', updatedAt: 1_000_000 },
      { id: 'timeless', title: 'when?', updatedAt: null },
    ]);
  });

  it('cuts a long title and keeps at most fifty', () => {
    const many = Array.from({ length: 70 }, (_, index) => ({
      id: `s${index}`,
      title: 'x'.repeat(400),
      updatedAt: 1_765_000_000_000 + index,
    }));
    const list = cleanEarlier(many, new Set());
    expect(list).toHaveLength(50);
    expect(list[0]?.id).toBe('s69');
    expect(list[0]?.title?.length).toBe(160);
    expect(list[0]?.title?.endsWith('…')).toBe(true);
  });
});
