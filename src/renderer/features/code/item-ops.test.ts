import { describe, expect, it } from 'vitest';
import type { Item } from '../../../shared/sessions';
import { withMeasuredChanges } from './item-ops';

const user = (id: string, seq: number, value: string): Item => ({
  id,
  seq,
  turnId: 'turn-1',
  at: seq,
  kind: 'user',
  text: value,
  attachments: [],
});

const turnEnd = (id: string, turnId: string, filesChanged: number): Item => ({
  id,
  seq: 9,
  turnId,
  at: 9,
  kind: 'turnEnd',
  summary: {
    status: 'completed',
    durationMs: 1200,
    model: 'Demo Swift',
    filesChanged,
    added: filesChanged,
    removed: 0,
    error: null,
  },
});

describe('what a turn changed, measured between its snapshots', () => {
  it('replaces the count the tool reported with what changed on disk', () => {
    const items = [user('u1', 1, 'Hello'), turnEnd('e1', 'turn-1', 0), turnEnd('e2', 'turn-2', 3)];
    const next = withMeasuredChanges(
      items,
      new Map([
        ['turn-1', { files: 2, added: 5, removed: 1 }],
        ['turn-2', { files: 0, added: 0, removed: 0 }],
      ]),
    );
    expect(next[0]).toBe(items[0]);
    expect(next[1]).toMatchObject({ summary: { filesChanged: 2, added: 5, removed: 1 } });
    // The tool said it edited three files; none is different after the turn.
    expect(next[2]).toMatchObject({ summary: { filesChanged: 0, added: 0, removed: 0 } });
    // The rest of the line stays as the tool reported it.
    expect(next[1]).toMatchObject({ summary: { model: 'Demo Swift', durationMs: 1200 } });
  });

  it('keeps the tool’s count where nothing was measured, and the list when nothing differs', () => {
    const items = [turnEnd('e1', 'turn-1', 2)];
    expect(withMeasuredChanges(items, new Map())).toBe(items);
    expect(
      withMeasuredChanges(items, new Map([['other', { files: 9, added: 9, removed: 9 }]])),
    ).toBe(items);
    expect(
      withMeasuredChanges(items, new Map([['turn-1', { files: 2, added: 2, removed: 0 }]])),
    ).toBe(items);
  });

  it('hands out the same item for the same measure, so its row does not draw again', () => {
    const items = [turnEnd('e1', 'turn-1', 0)];
    const first = withMeasuredChanges(
      items,
      new Map([['turn-1', { files: 1, added: 4, removed: 0 }]]),
    );
    const again = withMeasuredChanges(
      items,
      new Map([['turn-1', { files: 1, added: 4, removed: 0 }]]),
    );
    expect(again[0]).toBe(first[0]);
    const later = withMeasuredChanges(
      items,
      new Map([['turn-1', { files: 2, added: 6, removed: 0 }]]),
    );
    expect(later[0]).not.toBe(first[0]);
  });
});
